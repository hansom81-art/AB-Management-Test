#!/usr/bin/env bash
# 클라우드 세션이 시작될 때 고정 버전 Graphify CLI를 준비한다.
set -euo pipefail

[ "${CLAUDE_CODE_REMOTE:-}" = "true" ] || exit 0

cd "${CLAUDE_PROJECT_DIR:-$(dirname "$0")/../..}"

# 이미 같은 버전이 설치되어 있으면 install-graphify.sh가 재설치하지 않고 확인만 한다.
./scripts/install-graphify.sh >&2

# 이후 Bash 호출에서 graphify를 바로 찾을 수 있게 한다.
if [ -n "${CLAUDE_ENV_FILE:-}" ]; then
  echo "export PATH=\"$(uv tool dir --bin):\$PATH\"" >> "$CLAUDE_ENV_FILE"
fi
