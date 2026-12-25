#!/usr/bin/env bash
# 클라우드 세션이 시작될 때 고정 버전 Graphify CLI를 준비한다.
# Graphify는 선택 도구이므로 실패해도 항상 0으로 끝내고, 실패 사실을 사용자와 Claude에게 알린다.
set -u

[ "${CLAUDE_CODE_REMOTE:-}" = "true" ] || exit 0

# 메시지에는 JSON 이스케이프가 필요 없는 고정 문구만 넣는다. 상세 로그는 stderr에 남는다.
report() {
  printf '{"systemMessage":"%s","hookSpecificOutput":{"hookEventName":"SessionStart","additionalContext":"%s"}}\n' "$1" "$1"
  exit 0
}

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"

# settings.json의 훅 제한(120초)보다 먼저 끝나야 실패 메시지가 버려지지 않는다.
timeout -k 5 "${GRAPHIFY_INSTALL_TIMEOUT:-90}" "$root/scripts/install-graphify.sh" >&2
code=$?
case "$code" in
  0) ;;
  124 | 137) report "Graphify 준비 실패: 설치 시간 초과. Graphify 없이 일반 작업을 계속합니다." ;;
  *) report "Graphify 준비 실패: 설치 종료 코드 $code. Graphify 없이 일반 작업을 계속합니다." ;;
esac

if [ -n "${CLAUDE_ENV_FILE:-}" ]; then
  bin="$(uv tool dir --bin)"
  # 재개할 때 다시 실행되므로 같은 줄은 한 번만 넣는다.
  add_line() { grep -qxF -- "$1" "$CLAUDE_ENV_FILE" 2>/dev/null || printf '%s\n' "$1" >>"$CLAUDE_ENV_FILE"; }
  {
    # 외부 LLM과 claude CLI를 자동으로 호출하지 않게 한다.
    add_line 'export GRAPHIFY_BACKEND=none' &&
      # 이미 PATH에 있으면 기존 우선순위를 바꾸지 않는다.
      case ":$PATH:" in
        *":$bin:"*) ;;
        *) add_line "$(printf 'export PATH="$PATH":%q' "$bin")" ;;
      esac
  } || report "Graphify 설치는 성공했지만 환경 파일에 쓰지 못했습니다. 일반 작업에는 영향이 없습니다."
fi

report "Graphify 준비 완료: 고정 버전 설치를 확인했습니다."
