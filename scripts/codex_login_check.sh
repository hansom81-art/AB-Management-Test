#!/bin/sh
# Names the way Codex is logged in, for a computer that its owner controls. See docs/gpt-mailbox.md (#316, #340).
# Calls no model and no login, and never shows what Codex itself printed: that can hold part of a key or a mail address.
command -v codex >/dev/null 2>&1 || { echo "진단 끝: Codex를 찾지 못함"; exit 0; }
v=$(timeout 30 codex --version 2>/dev/null </dev/null | grep -oE '[0-9]+\.[0-9]+\.[0-9]+' | head -n 1)
echo "버전: ${v:-확인 못 함}"
check() {
  name=$1; shift
  out=$(timeout 30 env "$@" codex login status 2>&1 </dev/null); code=$?
  case "$code:$out" in
    0:*"Logged in using ChatGPT"*) kind="ChatGPT 로그인" ;;
    0:*"Amazon Bedrock"*|0:*"access token"*|0:*"workload identity"*) kind="그 밖의 로그인" ;;
    0:*"API key"*) kind="API 키" ;;
    0:*) kind="로그인됨, 방식 문구가 바뀜" ;;
    124:*) kind="시간 초과" ;;
    *:*"Not logged in"*) kind="로그인 안 됨" ;;
    *) kind="확인 중 오류" ;;
  esac
  echo "$name: $kind (종료 코드 $code)"
}
check "그대로"
check "키 설정을 빼고" -u OPENAI_API_KEY -u CODEX_API_KEY -u CODEX_ACCESS_TOKEN
echo "진단 끝"
