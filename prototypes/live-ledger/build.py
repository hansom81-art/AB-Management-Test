#!/usr/bin/env python3
"""Joins core.js and page.html. The sheet's address is given when publishing and never kept in the repository. See docs/live-ledger.md."""
import argparse
import pathlib
import re

HERE = pathlib.Path(__file__).parent


def join(file="", old=""):
    text = (HERE / "page.html").read_text()
    core = re.sub(r"\nif \(typeof module.*\n", "\n", (HERE / "core.js").read_text())
    for name, value in {"/*CORE*/": core, "/*FILE*/": file, "/*OLD*/": old}.items():
        assert text.count(name) == 1, name
        text = text.replace(name, value)
    return text


def page(file, old=""):
    if not re.fullmatch(r"[\w-]{20,}", file) or (old and not re.fullmatch(r"https://claude\.ai/[\w/-]+", old)):
        raise SystemExit("시트의 파일 번호나 이전 대장의 주소가 올바르지 않습니다")
    return join(file, old)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--file", required=True, help="시트의 파일 번호")
    parser.add_argument("--old", default="", help="이전 대장의 주소")
    parser.add_argument("--out", required=True, type=pathlib.Path, help="저장소 밖의 폴더")
    args = parser.parse_args()
    if HERE.parents[1] in args.out.resolve().parents or args.out.resolve() == HERE.parents[1]:
        raise SystemExit("실제 시트 번호가 들어가므로 저장소 안에는 만들지 않습니다")
    args.out.mkdir(parents=True, exist_ok=True)
    (args.out / "index.html").write_text(page(args.file, args.old))
    print(args.out / "index.html")
