#!/usr/bin/env python3
"""Copies the LOGOS screen into docs/logos and stamps its version. See docs/logos-demo.md.

The screen itself is edited only in prototypes/archive-ui/web. Files written by hand here are
index.html, manifest.webmanifest, sw.js, session.js and demo.css.
"""
import json
import pathlib
import sys

import dashboard_version

ROOT = pathlib.Path(__file__).parents[1]
SOURCE = ROOT / "prototypes" / "archive-ui"
APP = ROOT / "docs" / "logos"
COPIED = ("app.js", "model.js", "style.css", "icons/icon-192.png", "icons/icon-512.png",
          "icons/maskable-192.png", "icons/maskable-512.png")


def made():
    """What the generated files must contain, by name."""
    data = json.loads((SOURCE / "synthetic.json").read_text(encoding="utf-8"))
    if data["synthetic"] is not True or not all(
            r["ref"].startswith("synthetic/") for line in data["timeline"] for r in line["refs"]):
        raise SystemExit("합성 데이터만 공개할 수 있습니다")
    out = {name: (SOURCE / "web" / name).read_bytes() for name in COPIED}
    body = json.dumps(data, ensure_ascii=False, indent=1)
    out["demo.js"] = f"// 시험용 가상 기록. scripts/logos_demo.py made this file.\nexport default {body};\n".encode()
    return out


def main():
    for name, content in made().items():
        path = APP / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(content)
    dashboard_version.main(APP)


if __name__ == "__main__":
    sys.exit(main())
