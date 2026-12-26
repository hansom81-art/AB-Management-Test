#!/usr/bin/env python3
"""Copies design/base.css into the apps that use it. See docs/app-design.md.

app_design.py            refresh every existing copy
app_design.py 폴더 ...    also give it to these app folders
"""
import pathlib
import sys

ROOT = pathlib.Path(__file__).parents[1]
BASE = ROOT / "design" / "base.css"


def copies(root=ROOT):
    return sorted(p for top in ("docs", "prototypes") for p in (root / top).rglob("base.css"))


def main(folders):
    made = [pathlib.Path(f).resolve() for f in folders]
    for folder in made:
        if not (folder / "index.html").is_file():
            raise SystemExit(f"{folder}: index.html이 있는 앱 폴더를 지정하세요")
    for path in dict.fromkeys([*copies(), *(f / "base.css" for f in made)]):
        path.write_bytes(BASE.read_bytes())
        print(path)


if __name__ == "__main__":
    main(sys.argv[1:])
