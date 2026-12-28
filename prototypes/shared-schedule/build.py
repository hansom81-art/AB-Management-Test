#!/usr/bin/env python3
"""Joins the calendar of docs/workspace and the server into one Code.gs for Apps Script. See docs/shared-schedule.md."""
import base64
import hashlib
import json
import pathlib
import re

HERE = pathlib.Path(__file__).parent
ROOT = HERE.parents[1]
APP = ROOT / "docs" / "workspace"
TARGET = APP / "plan" / "code.js"


def plain(name):
    """A module without its import and export words."""
    text = re.sub(r"^import .*\n", "", (APP / name).read_text(), flags=re.M)
    return re.sub(r"^export ", "", text, flags=re.M)


def page():
    text = (HERE / "page.html").read_text()
    icon = APP / json.loads((APP / "manifest.webmanifest").read_text())["icons"][0]["src"]
    script = "\n".join([*map(plain, ("ui.js", "model.js", "schedule.js", "planner.js")), (HERE / "client.js").read_text()])
    assert "</script" not in script
    for name, value in {"/*BASE*/": (ROOT / "design" / "base.css").read_text(), "/*STYLE*/": (APP / "style.css").read_text(),
                        "/*ICON*/": "data:image/png;base64," + base64.b64encode(icon.read_bytes()).decode(), "/*CODE*/": script}.items():
        assert text.count(name) == 1, name
        text = text.replace(name, value)
    return text


def code():
    text = "\n".join([plain("schedule.js"), f"const MANUAL = {json.dumps((HERE / 'manual.txt').read_text(), ensure_ascii=False)};",
                      f"const PAGE = {json.dumps(page(), ensure_ascii=False)};", (HERE / "server.js").read_text()])
    return f"// AB WORKSPACE 공동 일정 · 코드 버전 {hashlib.sha256(text.encode()).hexdigest()[:8]}\n{text}"


def module():
    parts = {"code": code(), "manifest": (HERE / "appsscript.json").read_text()}
    return "// Made by prototypes/shared-schedule/build.py. Do not edit.\n" + "".join(
        f"export const {name} = {json.dumps(text, ensure_ascii=False)};\n" for name, text in parts.items())


if __name__ == "__main__":
    TARGET.write_text(module())
    print(TARGET.relative_to(ROOT))
