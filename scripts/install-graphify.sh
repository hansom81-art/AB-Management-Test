#!/usr/bin/env bash
# Graphify CLI를 격리된 uv tool 환경에 고정 버전으로 설치한다.
# 의존성도 EXCLUDE_NEWER 이전 배포본으로 제한해 같은 결과를 재현한다.
set -euo pipefail

VERSION="0.9.133"
EXCLUDE_NEWER="2026-12-24T12:00:00Z"

main() {
  command -v uv >/dev/null || { echo "uv가 필요합니다." >&2; exit 1; }
  uv tool install --exclude-newer "$EXCLUDE_NEWER" "graphifyy==$VERSION"
  verify_install
}

verify_install() {
  local bin actual
  bin="$(uv tool dir --bin)/graphify"
  actual="$("$bin" --version)"
  if [ "$actual" != "graphify $VERSION" ]; then
    echo "버전 불일치: $actual (기대값: $VERSION)" >&2
    exit 1
  fi
  echo "설치 확인: $actual ($bin)"
}

main "$@"
