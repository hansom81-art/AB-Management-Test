#!/usr/bin/env python3
"""Joins the calendar of docs/workspace and the server into one Code.gs for Apps Script. See docs/shared-schedule.md."""
import pathlib
import sys

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
import apps_script  # noqa: E402

ROOT, TARGET = apps_script.ROOT, apps_script.APP / "plan" / "code.js"


def code():
    return apps_script.code(HERE, "공동 일정", ["schedule.js"], ["ui.js", "model.js", "schedule.js", "planner.js"])


def module():
    return apps_script.module(HERE, code=code())


if __name__ == "__main__":
    TARGET.write_text(module())
    print(TARGET.relative_to(ROOT))
