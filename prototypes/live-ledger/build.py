#!/usr/bin/env python3
"""Joins core.js and page.html, and the board that Google's ledger opens with. The sheet's address is given when publishing and never kept in the repository. See docs/live-ledger.md."""
import argparse
import json
import pathlib
import re

HERE = pathlib.Path(__file__).parent


def join(file="", old="", own="", site=""):
    """`site`: the staff screen's own address, once one is approved. The ledger may then be shown there too (#394). Until then nothing of the page changes."""
    text = placed((HERE / "page.html").read_text(), site)
    core = source("core.js")
    for name, value in {"/*CORE*/": core, "/*FILE*/": file, "/*OLD*/": old, "/*OWN*/": own}.items():
        assert text.count(name) == 1, name
        text = text.replace(name, value)
    return text


def board(site=""):
    """The first screen of Google's ledger (#402): what is open now, with the whole ledger of page.html inside it behind a button."""
    text = placed((HERE / "board.html").read_text(), site)
    whole = json.dumps(join(site=site), ensure_ascii=False).replace("<", "\\u003c")  # no tag of it ends the script it stands in
    for name, value in {"/*CORE*/": source("core.js"), "/*BOARD*/": source("board.js"), '"/*LEDGER*/"': whole}.items():
        assert text.count(name) == 1, name
        text = text.replace(name, value)
    return text


def source(name):
    return re.sub(r"(?m)^if \(typeof module.*\n", "", (HERE / name).read_text())


def placed(text, site):
    if site:
        for before, after in {"INSIDE = TOP === HOME;": f"INSIDE = [HOME, {json.dumps(site)}].includes(TOP);", 'postMessage({ ledger: "shown" }, HOME)': 'postMessage({ ledger: "shown" }, TOP)'}.items():
            assert text.count(before) == 1, before
            text = text.replace(before, after)
    return text


def page(file, old="", own=""):
    if not re.fullmatch(r"[\w-]{20,}", file) or any(a and not re.fullmatch(r"https://claude\.ai/[\w/-]+", a) for a in (old, own)):
        raise SystemExit("시트의 파일 번호나 대장의 주소가 올바르지 않습니다")
    return join(file, old, own)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--file", required=True, help="시트의 파일 번호")
    parser.add_argument("--old", default="", help="이전 대장의 주소")
    parser.add_argument("--own", default="", help="이 대장의 주소. AB WORKSPACE에 등록하는 버튼에 씀")
    parser.add_argument("--out", required=True, type=pathlib.Path, help="저장소 밖의 폴더")
    args = parser.parse_args()
    if HERE.parents[1] in args.out.resolve().parents or args.out.resolve() == HERE.parents[1]:
        raise SystemExit("실제 시트 번호가 들어가므로 저장소 안에는 만들지 않습니다")
    args.out.mkdir(parents=True, exist_ok=True)
    (args.out / "index.html").write_text(page(args.file, args.old, args.own))
    print(args.out / "index.html")
