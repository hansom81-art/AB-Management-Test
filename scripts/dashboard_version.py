#!/usr/bin/env python3
"""Stamps docs/dashboard with a version made from its contents. See docs/dashboard.md."""
import datetime
import hashlib
import pathlib
import re
import sys

APP = pathlib.Path(__file__).parents[1] / "docs" / "dashboard"
STAMPED = ("index.html", "sw.js")
VERSION = re.compile(rb"\d{8}-[0-9a-f]{8}")


def digest():
    total = hashlib.sha256()
    for path in sorted(p for p in APP.rglob("*") if p.is_file()):
        name, data = path.relative_to(APP).as_posix(), path.read_bytes()
        total.update(name.encode() + b"\0" + (VERSION.sub(b"", data) if name in STAMPED else data) + b"\0")
    return total.hexdigest()[:8]


def current():
    """Every version written in the files. Exactly one value is correct."""
    return {v.decode() for name in STAMPED for v in VERSION.findall((APP / name).read_bytes())}


def main():
    if {v.split("-")[1] for v in current()} != {digest()}:
        new = f"{datetime.datetime.now(datetime.timezone.utc):%Y%m%d}-{digest()}".encode()
        for name in STAMPED:
            path = APP / name
            path.write_bytes(VERSION.sub(new, path.read_bytes()))
    print(*current())


if __name__ == "__main__":
    sys.exit(main())
