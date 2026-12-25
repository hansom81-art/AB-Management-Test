#!/usr/bin/env bash
# Graphify CLI를 격리된 uv tool 환경에 고정 버전으로 설치한다.
# 의존성도 EXCLUDE_NEWER 이전 배포본으로 제한해 같은 결과를 재현한다.
#   install-graphify.sh           설치하고 버전을 확인한다
#   install-graphify.sh --python  같은 작업 후 설치본의 Python 경로만 stdout에 출력한다
set -euo pipefail

VERSION="0.9.133"
EXCLUDE_NEWER="2026-12-24T12:00:00Z"

main() {
  command -v uv >/dev/null || { echo "uv가 필요합니다." >&2; exit 1; }
  # 다른 조건으로 설치된 같은 버전은 의존성이 다를 수 있어 다시 설치한다.
  local reinstall=--reinstall
  if installed_by_this_script; then reinstall=; fi
  uv tool install $reinstall --exclude-newer "$EXCLUDE_NEWER" "graphifyy==$VERSION" >&2
  verify_install
  case "${1:-}" in
    --python) echo "$PYTHON" ;;
    *) echo "설치 확인: graphify $VERSION ($BIN)" ;;
  esac
}

installed_by_this_script() {
  local receipt
  receipt="$(uv tool dir)/graphifyy/uv-receipt.toml"
  grep -qsxF "requirements = [{ name = \"graphifyy\", specifier = \"==$VERSION\" }]" "$receipt" &&
    grep -qsxF "exclude-newer = \"$EXCLUDE_NEWER\"" "$receipt"
}

# 실행 파일과 스킬이 쓰는 Python이 모두 고정 버전인지 확인한다.
verify_install() {
  local actual
  BIN="$(uv tool dir --bin)/graphify"
  PYTHON="$(uv tool dir)/graphifyy/bin/python"
  for actual in "$("$BIN" --version)" "$("$PYTHON" -m graphify --version)"; do
    if [ "$actual" != "graphify $VERSION" ]; then
      echo "버전 불일치: $actual (기대값: $VERSION)" >&2
      exit 1
    fi
  done
}

main "$@"
