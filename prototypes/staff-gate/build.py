#!/usr/bin/env python3
"""Joins the rules shared with the other apps and the staff gate into one Code.gs for Apps Script. See docs/staff-login.md."""
import hashlib
import pathlib
import re
import sys

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
import apps_script  # noqa: E402

ROOT, TARGET = apps_script.ROOT, apps_script.APP / "staff" / "code.js"


def placed(text, home):
    """origin.js for another address: only the tests use one that is not in the file."""
    if home is None:
        return text
    text, count = re.subn(r'(?m)^((?:export )?const HOME = ")[^"]*(";)$', lambda m: m[1] + home + m[2], text)
    assert count == 1
    return text


def code(home=None):
    # The request sheet is read as the alerts read it, and the schedule is judged as its own app judges it.
    text = "\n".join([(HERE.parent / "request-alert" / "rules.js").read_text(), apps_script.plain("schedule.js"), placed(apps_script.plain("staff/origin.js"), home),
                      *((HERE / name).read_text() for name in ("token.js", "server.js"))])
    return f"// AB WORKSPACE 직원 로그인 · 코드 버전 {hashlib.sha256(text.encode()).hexdigest()[:8]}\n{text}"


def module():
    return apps_script.module(HERE, code=code())


if __name__ == "__main__":
    TARGET.write_text(module())
    print(TARGET.relative_to(ROOT))
