#!/usr/bin/env python3
"""Joins the sources into one Code.gs that can be pasted into Apps Script. See docs/request-alert.md."""
import base64
import hashlib
import json
import pathlib

HERE = pathlib.Path(__file__).parent
ROOT = HERE.parents[1]


def trouble():
    """Error words and what to do, used by the script and by the setup page."""
    return json.loads((HERE / "trouble.json").read_text())


def code():
    app = ROOT / "docs" / "workspace"
    icon = app / json.loads((app / "manifest.webmanifest").read_text())["icons"][0]["src"]  # always the app's current logo
    page = (HERE / "page.html").read_text()
    for name, text in {"/*BASE*/": (ROOT / "design" / "base.css").read_text(),
                       "/*ICON*/": "data:image/png;base64," + base64.b64encode(icon.read_bytes()).decode()}.items():
        assert page.count(name) == 1, name
        page = page.replace(name, text)
    parts = [(HERE / name).read_text() for name in ("rules.js", "push.js", "server.js")]
    text = "\n".join([*parts, f"const TROUBLE = {json.dumps(trouble(), ensure_ascii=False)};", f"const PAGE = {json.dumps(page, ensure_ascii=False)};\n"])
    # The first line tells an old copy in the editor from the current one.
    return f"// AB WORKSPACE 업무 요청 알림 · 코드 버전 {hashlib.sha256(text.encode()).hexdigest()[:8]}\n{text}"


TARGET = ROOT / "docs" / "workspace" / "alert" / "code.js"


def module():
    """What the setup page copies: the script and its settings."""
    parts = {"code": code(), "manifest": (HERE / "appsscript.json").read_text(), "trouble": trouble()}
    return ("// Made by prototypes/request-alert/build.py. Do not edit.\n"
            + "".join(f"export const {name} = {json.dumps(text, ensure_ascii=False)};\n" for name, text in parts.items()))


if __name__ == "__main__":
    TARGET.write_text(module())
    print(TARGET.relative_to(ROOT))
