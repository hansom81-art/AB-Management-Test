#!/usr/bin/env bash
# OmniRoute 격리 설치 및 Claude Code 호환성 검증 (Linux 전용)
#
# - 임시 디렉터리에만 설치하고, 종료 시 모두 삭제한다.
# - 검증은 루프백만 있는 네트워크 네임스페이스에서 실행하므로 외부 호출이 불가능하다.
# - 환경 변수를 비우고(env -i) 임시 HOME을 써서 기존 Claude 설정/자격 증명에 접근하지 않는다.
#
# 사용법: bash scripts/omniroute/verify.sh
#   OMNIROUTE_PREFIX=<경로>  이미 설치해 둔 npm prefix를 재사용(설치 생략)
set -euo pipefail

VERSION=3.8.56
# npm 레지스트리에 게시된 omniroute@3.8.56 tarball의 sha512
INTEGRITY='sha512-d4xFX5Wj+unYDe2GyBNhz2jzo4IE3nnMszqow9jDXxk97cNdsI8KcNJhQK2qinf81TXppcZfXgmZJzRP1OUFqw=='
PORT=20999
BASE="http://127.0.0.1:$PORT"

# ---------------------------------------------------------------- 검증 단계
if [ "${1:-}" = "--inside" ]; then
  OMNI="$2/bin/omniroute"
  FAILED=0
  SERVER=
  check() { # check <설명> <명령...>
    local name=$1; shift
    if "$@" >/dev/null 2>&1; then echo "PASS  $name"; else echo "FAIL  $name"; FAILED=1; fi
  }
  status() { curl -s -m 15 -o "$HOME/body" -w '%{http_code}' "$@" || true; }
  start() { # start <REQUIRE_API_KEY 값>
    REQUIRE_API_KEY=$1 "$OMNI" serve --port "$PORT" --no-open --no-tray --no-recovery \
      >"$HOME/server.log" 2>&1 &
    SERVER=$!
    for _ in $(seq 60); do
      [ "$(status "$BASE/api/monitoring/health")" = 200 ] && return 0
      kill -0 "$SERVER" 2>/dev/null || break
      sleep 1
    done
    echo "FAIL  서버 시작"; tail -30 "$HOME/server.log"; exit 1
  }
  stop() {
    kill "$SERVER" 2>/dev/null || true
    wait "$SERVER" 2>/dev/null || true
    for _ in $(seq 20); do
      [ "$(status "$BASE/api/monitoring/health")" = 000 ] && return 0
      sleep 0.5
    done
    echo "FAIL  서버 종료"; exit 1
  }
  loopback_only() { # LISTEN(0A) 소켓이 모두 127.0.0.1(IPv4)인지 확인
    awk 'FNR > 1 && $4 == "0A" { n++; if ($2 !~ /^0100007F:/) bad = 1 }
         END { exit !(n > 0 && !bad) }' $(ls /proc/net/tcp /proc/net/tcp6 2>/dev/null)
  }

  # 새 네임스페이스의 lo 인터페이스 활성화 (SIOCSIFFLAGS)
  python3 -c 'import fcntl,socket,struct
fcntl.ioctl(socket.socket(), 0x8914, struct.pack("16sH14x", b"lo", 0x49))'

  check "외부 네트워크 차단" bash -c '! curl -s -m 5 https://registry.npmjs.org/'
  check "CLI 버전 = $VERSION" test "$("$OMNI" --version | tail -1)" = "$VERSION"

  echo "-- API 키 필수 모드"
  start true
  check "서버 시작 및 상태 확인(HTTP 200)" grep -q '"status":"healthy"' "$HOME/body"
  check "루프백(127.0.0.1)에만 바인딩" loopback_only
  check "omniroute health" env PORT="$PORT" "$OMNI" health
  check "키 없는 /v1/models 거부(401)" test "$(status "$BASE/v1/models")" = 401
  check "키 없는 /v1/messages 거부(401)" test "$(status -X POST "$BASE/v1/messages" \
    -H 'content-type: application/json' -H 'anthropic-version: 2023-06-01' \
    -d '{"model":"none/none","max_tokens":1,"messages":[{"role":"user","content":"x"}]}')" = 401
  check "오류가 Anthropic 형식" grep -q '"type":"error".*authentication_error' "$HOME/body"

  "$OMNI" run claude --base-url "$BASE" --api-key dummy-not-a-key --dry-run --json \
    >"$HOME/run.txt" 2>&1 || true
  check "run claude dry-run: 주소" grep -q "\"baseUrl\": \"$BASE\"" "$HOME/run.txt"
  check "run claude dry-run: 연결 변수" bash -c \
    "grep -q ANTHROPIC_BASE_URL '$HOME/run.txt' && grep -q ANTHROPIC_AUTH_TOKEN '$HOME/run.txt'"
  check "run claude dry-run: 토큰 미출력" bash -c "! grep -q dummy-not-a-key '$HOME/run.txt'"

  if command -v claude >/dev/null; then
    # 가짜 토큰이므로 게이트웨이의 401에서 끝난다. 모델 호출은 발생하지 않는다.
    ANTHROPIC_BASE_URL="$BASE" ANTHROPIC_AUTH_TOKEN=dummy-not-a-key \
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1 CLAUDE_CODE_MAX_RETRIES=0 \
      timeout 40 claude -p x --model none/none </dev/null >"$HOME/claude.txt" 2>&1 || true
    check "실제 claude CLI가 게이트웨이의 401을 수신" grep -q 401 "$HOME/claude.txt"
  else
    echo "SKIP  claude CLI 없음"
  fi
  stop

  # setup-claude는 모델 목록을 조회하므로, 외부가 차단된 이 환경에서만 키 요구를 끈다.
  echo "-- 키 요구 해제 모드(setup-claude dry-run용)"
  start false
  check "/v1/models 조회(200)" test "$(status "$BASE/v1/models")" = 200
  "$OMNI" setup-claude --remote "$BASE" --dry-run >"$HOME/setup.txt" 2>&1 || true
  check "setup-claude dry-run 완료" grep -q '\[dry-run\] [0-9]* profiles would be written' "$HOME/setup.txt"
  grep -o '\[dry-run\] [0-9]* profiles.*' "$HOME/setup.txt" || true
  check "dry-run이 프로필을 쓰지 않음" test ! -e "$HOME/.claude/profiles"
  stop

  echo "NOTE  시작 시 접속을 시도한(차단된) 외부 호스트:"
  grep -ohE 'EAI_AGAIN [a-z0-9-]+(\.[a-z0-9-]+)+' "$HOME/server.log" | awk '{print "      " $2}' | sort -u || true
  [ "$FAILED" = 0 ] && echo "결과: 통과 (실제 모델 연동은 검증하지 않음)" || echo "결과: 실패"
  exit "$FAILED"
fi

# ---------------------------------------------------------------- 설치 단계
for c in node npm curl python3 openssl unshare; do
  command -v "$c" >/dev/null || { echo "필요한 명령이 없습니다: $c" >&2; exit 2; }
done
node -e 'const [a,b,c]=process.versions.node.split(".").map(Number);
process.exit((a===22&&(b>22||(b===22&&c>=2)))||(a>=24&&a<27)?0:1)' ||
  { echo "Node.js >=22.22.2 <23 또는 >=24 <27 이 필요합니다: $(node -v)" >&2; exit 2; }
unshare -rn true 2>/dev/null ||
  { echo "네트워크 네임스페이스(unshare -rn)를 쓸 수 없어 중단합니다." >&2; exit 2; }

SELF=$(realpath "$0")
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
mkdir "$WORK/home"
cd "$WORK"

PREFIX=${OMNIROUTE_PREFIX:-}
if [ -z "$PREFIX" ]; then
  PREFIX="$WORK/prefix"
  echo "omniroute@$VERSION 내려받는 중..."
  npm pack "omniroute@$VERSION" --silent >/dev/null
  TARBALL="$WORK/omniroute-$VERSION.tgz"
  ACTUAL="sha512-$(openssl dgst -sha512 -binary "$TARBALL" | openssl base64 -A)"
  [ "$ACTUAL" = "$INTEGRITY" ] || { echo "무결성 불일치: $ACTUAL" >&2; exit 1; }
  echo "무결성 확인 완료. 설치 중(약 2.5GB)..."
  npm install -g --prefix "$PREFIX" --ignore-scripts --no-audit --no-fund "$TARBALL"
fi

env -i PATH="$PATH" HOME="$WORK/home" DATA_DIR="$WORK/home/data" \
  OMNIROUTE_SERVER_HOST=127.0.0.1 OMNIROUTE_NO_UPDATE_NOTIFIER=1 \
  ARENA_ELO_SYNC_ENABLED=false MODELS_DEV_SYNC_ENABLED=false MODEL_SYNC_INTERVAL_HOURS=0 \
  unshare -rn --pid --fork --mount-proc bash "$SELF" --inside "$PREFIX"
