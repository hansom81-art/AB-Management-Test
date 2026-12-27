"""사용자의 Apps Script에 저장된 알림 코드가 어느 버전인지 확인한다. 읽기만 한다. 방법은 docs/request-alert.md.

사용법: python3 -I scripts/alert_installed.py 내려받은파일.txt
파일은 Google Drive 커넥터의 download_file_content 결과(exportMimeType application/vnd.google-apps.script+json)이다.
"""
import base64
import json
import pathlib
import re
import sys

ALERT = pathlib.Path(__file__).parents[1] / "docs" / "workspace" / "alert"
MARK = re.compile(r"\A// AB WORKSPACE 업무 요청 알림 · 코드 버전 ([0-9a-f]{8})$", re.M)


def clean(text):
    return text.replace("\r\n", "\n").strip()


def published():
    line = next(x for x in (ALERT / "code.js").read_text(encoding="utf-8").splitlines() if x.startswith("export const code = "))
    return json.loads(line.removeprefix("export const code = ").rstrip().rstrip(";"))


def check(exported, current):
    """코드 본문은 출력하지 않는다. 실행 중인 배포는 저장본과 같거나 더 오래된 것이다."""
    files = json.loads(base64.b64decode(exported["content"]))["files"]
    newest = MARK.match(clean(current))[1]
    for file in files:
        source = clean(file.get("source", ""))
        found = MARK.match(source)
        if found:
            same = source == clean(current)
            return {"alert": True, "saved": found[1], "published": newest,
                    "state": "최신 코드 저장됨" if same else "저장본이 고쳐짐" if found[1] == newest else "이전 코드"}
    return {"alert": False, "saved": None, "published": newest, "state": "알림 프로젝트가 아님"}


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    print(json.dumps(check(json.loads(pathlib.Path(sys.argv[1]).read_text(encoding="utf-8")), published()), ensure_ascii=False))
