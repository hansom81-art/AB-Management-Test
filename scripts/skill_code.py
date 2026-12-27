#!/usr/bin/env python3
"""Renews the code in the shared skill after its text changed. See docs/supervision.md."""
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).parent / "agent-run"))
from supervise import CODE, SKILL, skill_facts  # noqa: E402

if __name__ == "__main__":
    text = SKILL.read_text(encoding="utf-8")
    SKILL.write_text(CODE.sub(f"적용 코드: `{skill_facts(text)[0]}`", text), encoding="utf-8")
