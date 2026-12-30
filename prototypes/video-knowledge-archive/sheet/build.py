#!/usr/bin/env python3
"""Joins the archive's own screen, its rules and server.js into one Code.gs for Apps Script. See docs/video-archive-sheet.md.

python3 build.py FOLDER    writes Code.gs and appsscript.json there. Nothing is installed or sent.
python3 build.py install   the copy that docs/guides/bch-sheet.json asks the owner to paste. Run it after every change.
"""
import base64
import hashlib
import json
import pathlib
import re
import sys

HERE = pathlib.Path(__file__).resolve().parent
APP = HERE.parent
WEB, SHARED = APP / "web", APP / "firebase" / "web"
# What the sheet's page may do by itself: nothing. Google's own scripts are not limited, so that its bridge to server.js works.
POLICY = "connect-src 'none'; img-src data:; media-src 'none'; frame-src 'none'; worker-src 'none'; object-src 'none'; form-action 'none'; base-uri 'none'"


def scope(name, path):
    """An ES module as one constant, since the page is a single script. Its imports become the constants made before it."""
    text = path.read_text(encoding="utf-8")
    known = {"model.js": "model", "records.js": "records_", "store.js": "store_", "api.js": "bridge_"}

    def taken(match):
        what, source = match[1], pathlib.PurePosixPath(match[2]).name
        if source.endswith(".json"):
            return f"const {what} = {json.dumps(json.loads((APP / source).read_text(encoding='utf-8')), ensure_ascii=False)};\n"
        return "" if what.startswith("* as ") and what[5:] == known[source] else f"const {what} = {known[source]};\n"
    text = re.sub(r'^import (.+?) from "([^"]+)"[^\n]*\n', taken, text, flags=re.M)
    out = re.findall(r"^export (?:async )?(?:const|function) (\w+)", text, flags=re.M)
    text = re.sub(r"^export ", "", text, flags=re.M)
    if re.search(r"^(import|export)\b", text, re.M):
        raise SystemExit(f"{path.name}: 알 수 없는 import 또는 export")
    return f"const {name} = (() => {{\n{text}\nreturn {{ {', '.join(out)} }};\n}})();\n"


def page():
    script = "".join(scope(*x) for x in (("model", SHARED / "model.js"), ("records_", SHARED / "records.js"), ("store_", HERE / "store.js"),
                                        ("bridge_", HERE / "client.js"), ("app_", WEB / "app.js")))
    if re.search(r"</script|<!--", script):
        raise SystemExit("화면 코드에 HTML을 끊는 글자가 있습니다")
    text = (WEB / "index.html").read_text(encoding="utf-8")
    text = re.sub(r"^<(?:link|script)\b.*\n", "", text, flags=re.M)
    icon = "data:image/png;base64," + base64.b64encode((WEB / "icons" / "bch-1-192.png").read_bytes()).decode()
    style = "\n".join((WEB / n).read_text(encoding="utf-8") for n in ("base.css", "style.css"))
    for old, new in (('<meta charset="utf-8">\n', f'<meta charset="utf-8">\n<meta http-equiv="Content-Security-Policy" content="{POLICY}">\n'),
                     ("icons/bch-1-192.png", icon), ("</head>", f"<style>\n{style}\n</style>\n</head>"), ("</body>", f"<script>\n(() => {{\n{script}}})();\n</script>\n</body>")):
        if text.count(old) != 1:
            raise SystemExit(f"index.html이 바뀌어 화면을 만들 수 없습니다: {old.strip()[:30]}")
        text = text.replace(old, new)
    return text


def code():
    text = f"const PAGE = {json.dumps(page(), ensure_ascii=False)};\n" + (HERE / "server.js").read_text(encoding="utf-8")
    return f"// BCH 영상 보관함 · 코드 버전 {hashlib.sha256(text.encode()).hexdigest()[:8]}\n{text}"


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit(__doc__)
    folder = pathlib.Path(sys.argv[1])
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "Code.gs").write_text(code(), encoding="utf-8")
    (folder / "appsscript.json").write_text((HERE / "appsscript.json").read_text(encoding="utf-8"), encoding="utf-8")
    print(f"{folder}/Code.gs, {folder}/appsscript.json")
