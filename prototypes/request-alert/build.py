#!/usr/bin/env python3
"""Joins the sources into one Code.gs that can be pasted into Apps Script. See docs/request-alert.md."""
import base64
import hashlib
import importlib.util
import json
import pathlib
import re

HERE = pathlib.Path(__file__).parent
ROOT = HERE.parents[1]


def trouble():
    """Error words and what to do, used by the script and by the setup page."""
    return json.loads((HERE / "trouble.json").read_text())


def ledger():
    """The board and the ledger of docs/live-ledger.md, for the script to serve. Without an address: the script knows its own sheet."""
    spec = importlib.util.spec_from_file_location("live_ledger_build", HERE.parent / "live-ledger" / "build.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.board(site=re.search(r'(?m)^export const HOME = "([^"]*)";$', (ROOT / "docs/workspace/staff/origin.js").read_text())[1])


def code():
    app = ROOT / "docs" / "workspace"
    icon = app / json.loads((app / "manifest.webmanifest").read_text())["icons"][0]["src"]  # always the app's current logo
    page = (HERE / "page.html").read_text()
    for name, text in {"/*BASE*/": (ROOT / "design" / "base.css").read_text(),
                       "/*ICON*/": "data:image/png;base64," + base64.b64encode(icon.read_bytes()).decode()}.items():
        assert page.count(name) == 1, name
        page = page.replace(name, text)
    parts = [(HERE / name).read_text() for name in ("rules.js", "push.js", "server.js")]
    text = "\n".join([*parts, f"const TROUBLE = {json.dumps(trouble(), ensure_ascii=False)};", f"const LEDGER = {json.dumps(ledger(), ensure_ascii=False)};", f"const PAGE = {json.dumps(page, ensure_ascii=False)};\n"])
    version = hashlib.sha256(text.encode()).hexdigest()[:8]
    # The first line tells an old copy in the editor from the current one, and VERSION tells which copy is really running.
    return f'// AB WORKSPACE 업무 요청 알림 · 코드 버전 {version}\nconst VERSION = "{version}";\n{text}'


def latest():
    """What the running script compares itself with."""
    text = code()
    return json.dumps({"version": re.search(r'^const VERSION = "(\w+)";$', text, re.M)[1], "level": int(re.search(r"^const LEVEL = (\d+);$", text, re.M)[1])}) + "\n"


TARGET = ROOT / "docs" / "workspace" / "alert" / "code.js"
LATEST = TARGET.with_name("version.json")


def module():
    """What the setup page copies: the script and its settings."""
    parts = {"code": code(), "manifest": (HERE / "appsscript.json").read_text(), "trouble": trouble()}
    return ("// Made by prototypes/request-alert/build.py. Do not edit.\n"
            + "".join(f"export const {name} = {json.dumps(text, ensure_ascii=False)};\n" for name, text in parts.items()))


if __name__ == "__main__":
    TARGET.write_text(module())
    LATEST.write_text(latest())
    print(TARGET.relative_to(ROOT))
