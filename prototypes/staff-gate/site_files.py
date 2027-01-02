#!/usr/bin/env python3
"""Puts the staff screen, and nothing else, into an empty folder: the whole content of its own address. See docs/staff-launch.md."""
import argparse
import pathlib
import re
import sys

import board
import build

# Other apps, their settings and the installation page stay out: whatever runs on that address could read a sign-in.
FILES = ("base.css", "style.css", "ledger.css", "ledgerview.js", "model.js", "planner.js", "schedule.js", "ui.js", "icons/ab-3-48.png", "icons/ab-3-192.png", "icons/ab-3-512.png", "icons/ab-3-maskable-192.png", "icons/ab-3-maskable-512.png",
         "staff/index.html", "staff/staff.css", "staff/staff.js", "staff/drive.js", "staff/qr.js", "staff/origin.js", "staff/app.webmanifest", "staff/page.html")


def value(name):
    return re.search(rf'(?m)^export const {name} = "([^"]*)";$', (build.apps_script.APP / "staff" / "origin.js").read_text())[1]


def wrong(home):
    """Why an address cannot be used, or None."""
    if not home:
        return "전용 주소를 --home으로 적어 주세요."
    if not re.fullmatch(r"https://[a-z0-9-]+(\.[a-z0-9-]+)+", home):
        return "주소는 https://로 시작하고 경로와 포트가 없어야 합니다."
    if home == value("SHARED"):
        return "다른 앱과 함께 쓰는 주소입니다."
    return None


def make(target, home):
    if target.exists() and any(target.iterdir()):
        raise SystemExit(f"{target}이(가) 비어 있지 않습니다.")
    for name in FILES:
        data = (build.apps_script.APP / name).read_bytes()
        if name == "staff/origin.js":
            data = build.placed(data.decode(), home).encode()
        path = target / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
    for name, text in board.files().items():
        (target / "staff" / name).write_text(text)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("target", type=pathlib.Path)
    parser.add_argument("--home", default="", help="직원 화면의 전용 주소. 예: https://조직이름.github.io")
    parser.add_argument("--test-home", help="시험용 주소. 배포할 파일에는 쓰지 않는다")
    given = parser.parse_args()
    if given.test_home is None and (why := wrong(given.home)):
        sys.exit(why)
    make(given.target, given.test_home or given.home)
    print(given.target)
