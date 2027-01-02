#!/usr/bin/env python3
"""Joins the day records of docs/workspace and the server into one Code.gs for Apps Script. See docs/work-records.md."""
import pathlib
import sys

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
import apps_script  # noqa: E402

ROOT, TARGET = apps_script.ROOT, apps_script.APP / "records" / "code.js"


def code():
    return apps_script.code(HERE, "개인 업무자료", ["schedule.js", "records.js", "recordplan.js"],
                            ["ui.js", "model.js", "schedule.js", "records.js", "recordplan.js", "topicview.js", "recordview.js"])


def module():
    return apps_script.module(HERE, code=code())


if __name__ == "__main__":
    TARGET.write_text(module())
    print(TARGET.relative_to(ROOT))
