#!/usr/bin/env python3
"""Joins the sources into one Code.gs that can be pasted into Apps Script. See docs/request-alert.md."""
import base64
import json
import pathlib
import sys

HERE = pathlib.Path(__file__).parent
ROOT = HERE.parents[1]


def code():
    app = ROOT / "docs" / "workspace"
    icon = app / json.loads((app / "manifest.webmanifest").read_text())["icons"][0]["src"]  # always the app's current logo
    page = (HERE / "page.html").read_text()
    for name, text in {"/*BASE*/": (ROOT / "design" / "base.css").read_text(),
                       "/*ICON*/": "data:image/png;base64," + base64.b64encode(icon.read_bytes()).decode()}.items():
        assert page.count(name) == 1, name
        page = page.replace(name, text)
    parts = [(HERE / name).read_text() for name in ("rules.js", "push.js", "server.js")]
    return "\n".join([*parts, f"const PAGE = {json.dumps(page, ensure_ascii=False)};\n"])


def main(out):
    out = pathlib.Path(out)
    out.mkdir(parents=True, exist_ok=True)
    (out / "Code.gs").write_text(code())
    manifest = (HERE / "appsscript.json").read_text()
    (out / "appsscript.json").write_text(manifest)
    # The form in which Google Drive takes in a whole script project.
    files = [{"name": "appsscript", "type": "json", "source": manifest}, {"name": "Code", "type": "server_js", "source": code()}]
    (out / "project.json").write_text(json.dumps({"files": files}, ensure_ascii=False))
    print(out / "Code.gs")


if __name__ == "__main__":
    main(*sys.argv[1:])
