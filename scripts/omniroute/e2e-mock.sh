#!/usr/bin/env bash
# OmniRoute 전체 연결 시험 (Linux 전용, 실제 모델/계정/비용 없음)
#
# claude CLI -> OmniRoute -> 가짜 Anthropic 서버(mock-anthropic.mjs) 경로에서
# 키 인증, 스트리밍, 도구 호출, 종료와 원상 복구를 확인한다.
# 외부 네트워크가 없는 네임스페이스와 임시 HOME에서 실행하고 끝나면 모두 삭제한다.
#
# 사용법: bash scripts/omniroute/e2e-mock.sh
#   OMNIROUTE_PREFIX=<경로>  이미 설치해 둔 npm prefix를 재사용(설치 생략)
set -euo pipefail

VERSION=3.8.56
INTEGRITY='sha512-d4xFX5Wj+unYDe2GyBNhz2jzo4IE3nnMszqow9jDXxk97cNdsI8KcNJhQK2qinf81TXppcZfXgmZJzRP1OUFqw=='
BASE=http://127.0.0.1:20128
MOCK_PORT=20777

if [ "${1:-}" = "--inside" ]; then
  OMNI="$2/bin/omniroute"; HERE=$3; FAILED=0
  cd "$HOME"
  check() { local n=$1; shift; if "$@" >/dev/null 2>&1; then echo "PASS  $n"; else echo "FAIL  $n"; FAILED=1; fi; }
  api() { curl -s -m 20 -b jar -c jar -H 'content-type: application/json' -H "origin: $BASE" "$@"; }
  field() { python3 -I -c 'import json,sys
d=json.load(sys.stdin)
for k in sys.argv[1].split("."): d=d[k]
print(d)' "$1"; }
  message() { curl -s -m 20 -o body -w '%{http_code}' "$BASE/v1/messages" -H "authorization: Bearer $1" \
    -H 'content-type: application/json' -H 'anthropic-version: 2023-06-01' \
    -d '{"model":"mock/mock-model","max_tokens":20,"messages":[{"role":"user","content":"x"}]}'; }

  # 새 네임스페이스의 lo 인터페이스 활성화 (SIOCSIFFLAGS)
  python3 -I -c 'import fcntl,socket,struct
fcntl.ioctl(socket.socket(), 0x8914, struct.pack("16sH14x", b"lo", 0x49))'
  check "외부 네트워크 차단" bash -c '! curl -s -m 5 https://api.anthropic.com/'

  # 사용자가 이미 쓰던 Claude 설정이 있다고 가정하고, 끝까지 바뀌지 않는지 본다.
  mkdir -p .claude; echo '{"env":{"MY_EXISTING_SETTING":"1"}}' >.claude/settings.json
  BEFORE=$(sha256sum .claude/settings.json)
  echo FILE-MARKER-77 >note.txt

  node "$HERE/mock-anthropic.mjs" "$MOCK_PORT" "$HOME/mock.log" "$HOME/note.txt" FILE-MARKER-77 &
  "$OMNI" serve --no-open --no-tray --no-recovery >server.log 2>&1 &
  for _ in $(seq 60); do curl -sf -m 5 -o /dev/null "$BASE/api/monitoring/health" && break; sleep 1; done
  check "서버 시작" curl -sf -m 5 "$BASE/api/monitoring/health"

  check "관리자 로그인" grep -q '"success":true' <(api "$BASE/api/auth/login" -d "{\"password\":\"$INITIAL_PASSWORD\"}")
  NODE=$(api "$BASE/api/provider-nodes" -d "{\"name\":\"mock\",\"prefix\":\"mock\",\"type\":\"anthropic-compatible\",\"baseUrl\":\"http://127.0.0.1:$MOCK_PORT/v1\"}" | field node.id)
  api "$BASE/api/providers" -d "{\"provider\":\"$NODE\",\"name\":\"mock\",\"apiKey\":\"fake-upstream-key\"}" >/dev/null
  api "$BASE/api/provider-models" -d "{\"provider\":\"$NODE\",\"modelId\":\"mock-model\",\"modelName\":\"mock\"}" >/dev/null
  KEY=$(api "$BASE/api/keys" -d '{"name":"e2e"}' | field key)

  check "잘못된 키 거부(401)" test "$(message wrong-key)" = 401
  check "발급한 키로 메시지 응답(200)" test "$(message "$KEY")" = 200
  check "가짜 서버의 응답이 그대로 전달됨" grep -q MOCK_PLAIN body

  OMNIROUTE_API_KEY=$KEY CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1 timeout 60 \
    "$OMNI" run claude --api-key-env OMNIROUTE_API_KEY --model mock/mock-model -- \
    -p "read the note" --allowedTools Read </dev/null >claude.txt 2>&1 || true
  check "claude CLI: 스트리밍으로 도구 호출을 받아 파일을 읽고 결과를 회신" \
    grep -q '"stream":true,"hasTool":true,"toolResultOk":true' mock.log
  check "claude CLI: 최종 답변 수신" grep -q MOCK_E2E_OK claude.txt
  check "공급자에게는 공급자 키만 전달(게이트웨이 키 미전달)" bash -c "! grep -qF '$KEY' mock.log && grep -q fake-upstream-key mock.log"

  "$OMNI" stop >/dev/null 2>&1 || true
  check "서버 종료" bash -c "! curl -s -m 5 $BASE/"
  check "기존 Claude 설정 파일이 바뀌지 않음" test "$BEFORE" = "$(sha256sum .claude/settings.json)"
  check "Claude 설정에 게이트웨이 주소가 남지 않음" bash -c '! grep -rqs --include="*.json" ANTHROPIC_BASE_URL .claude .claude.json'
  [ "$FAILED" = 0 ] && echo "결과: 통과 (가짜 모델 서버 기준. 실제 모델 연동은 검증하지 않음)" || {
    echo "결과: 실패"; tail -20 claude.txt server.log; }
  exit "$FAILED"
fi

for c in node npm curl python3 openssl unshare claude; do
  command -v "$c" >/dev/null || { echo "필요한 명령이 없습니다: $c" >&2; exit 2; }
done
unshare -rn true 2>/dev/null || { echo "네트워크 네임스페이스(unshare -rn)를 쓸 수 없어 중단합니다." >&2; exit 2; }

HERE=$(dirname "$(realpath "$0")")
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
mkdir "$WORK/home"
cd "$WORK"
PREFIX=${OMNIROUTE_PREFIX:-}
if [ -z "$PREFIX" ]; then
  PREFIX="$WORK/prefix"
  echo "omniroute@$VERSION 설치 중(약 2.5GB)..."
  npm pack "omniroute@$VERSION" --silent >/dev/null
  ACTUAL="sha512-$(openssl dgst -sha512 -binary "omniroute-$VERSION.tgz" | openssl base64 -A)"
  [ "$ACTUAL" = "$INTEGRITY" ] || { echo "무결성 불일치: $ACTUAL" >&2; exit 1; }
  npm install -g --prefix "$PREFIX" --ignore-scripts --include=optional --no-audit --no-fund "$WORK/omniroute-$VERSION.tgz"
fi

env -i PATH="$PATH" HOME="$WORK/home" DATA_DIR="$WORK/home/data" \
  OMNIROUTE_SERVER_HOST=127.0.0.1 REQUIRE_API_KEY=true INITIAL_PASSWORD=local-test-only \
  OMNIROUTE_NO_UPDATE_NOTIFIER=1 \
  unshare -rn --pid --fork --kill-child --mount-proc bash "$HERE/e2e-mock.sh" --inside "$PREFIX" "$HERE"
