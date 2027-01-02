"""Joins modules of docs/workspace, a server and a page into one Code.gs that a person pastes into Apps Script.
Used by shared-schedule/build.py and work-records/build.py."""
import base64
import hashlib
import json
import pathlib
import re

ROOT = pathlib.Path(__file__).parents[1]
APP = ROOT / "docs" / "workspace"


def plain(name):
    """A module without its import and export words."""
    text = re.sub(r"^import .*\n", "", (APP / name).read_text(), flags=re.M)
    return re.sub(r"^export ", "", text, flags=re.M)


def page(here, modules):
    text = (here / "page.html").read_text()
    icon = APP / json.loads((APP / "manifest.webmanifest").read_text())["icons"][0]["src"]
    own = here / "style.css"  # only for this app: a change of docs/workspace/style.css would be a new version of every private app
    script = "\n".join([*map(plain, modules), (here / "client.js").read_text()])
    assert "</script" not in script
    for name, value in {"/*BASE*/": (ROOT / "design" / "base.css").read_text(), "/*STYLE*/": (APP / "style.css").read_text() + (own.read_text() if own.exists() else ""),
                        "/*ICON*/": "data:image/png;base64," + base64.b64encode(icon.read_bytes()).decode(), "/*CODE*/": script}.items():
        assert text.count(name) == 1, name
        text = text.replace(name, value)
    return text


def code(here, title, rules, modules):
    """rules: what the server runs too. modules: what the page runs."""
    text = "\n".join([*map(plain, rules), f"const MANUAL = {json.dumps((here / 'manual.txt').read_text(), ensure_ascii=False)};",
                      f"const PAGE = {json.dumps(page(here, modules), ensure_ascii=False)};", (here / "server.js").read_text()])
    return f"// AB WORKSPACE {title} · 코드 버전 {hashlib.sha256(text.encode()).hexdigest()[:8]}\n{text}"


def module(here, **parts):
    parts["manifest"] = (here / "appsscript.json").read_text()
    return f"// Made by prototypes/{here.name}/build.py. Do not edit.\n" + "".join(
        f"export const {name} = {json.dumps(text, ensure_ascii=False)};\n" for name, text in parts.items())
