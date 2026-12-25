"""proactive-collaboration 스킬이 안내하는 명령과 분류가 실제 도구와 맞는지 확인한다 (#92)."""
import contextlib
import io
import re
import shlex
import subprocess
import sys
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts/agent-run"))
import agent_run  # noqa: E402
import ask  # noqa: E402

TEXT = (ROOT / ".claude/skills/proactive-collaboration/SKILL.md").read_text(encoding="utf-8")


class CollaborationSkill(unittest.TestCase):
    def test_every_command_is_accepted_by_the_real_parser(self):
        found = re.findall(r"^python3 scripts/agent-run/(ask)\.py (.+)$|`(ask|agent_run)\.py ([^`]+ [^`]+)`", TEXT, re.M)
        lines = [(a or c, b or d) for a, b, c, d in found]
        self.assertEqual(len(lines), 6)
        for tool, line in lines:
            module = {"ask": ask, "agent_run": agent_run}[tool]
            line = line.replace("--issue N", "--issue 1").replace("--needs 종류", "--needs 권한")
            # The parser runs for real; the first GitHub access stops the command.
            with self.subTest(line=line), mock.patch.object(module, "GitHub", side_effect=EOFError), \
                    contextlib.redirect_stderr(io.StringIO()) as err:
                try:
                    module.main(["--repo", "o/r", *shlex.split(line)])
                except EOFError:
                    continue
                except SystemExit:
                    pass
                self.fail(err.getvalue() or "GitHub 접근 전에 끝남")

    def test_user_only_reasons_match_the_tool(self):
        rows = re.findall(r"^\| [^|]+ \| (\w+) \|$", TEXT, re.M)
        self.assertEqual(sorted(rows), sorted(agent_run.NEEDS))

    def test_single_skill_and_always_on_rule(self):
        self.assertTrue(TEXT.startswith("---\nname: proactive-collaboration\n"))
        rule = (ROOT / ".claude/rules/problem-solving.md").read_text(encoding="utf-8")
        self.assertIn("`proactive-collaboration` 스킬을 호출", rule)
        old = subprocess.run(["git", "grep", "-l", "gpt-" + "loop"], cwd=ROOT, capture_output=True, text=True)
        self.assertEqual(old.stdout, "")


    def test_every_ai_starts_from_the_same_document(self):
        for name, target in (("AGENTS.md", "docs/collaboration.md"), ("GEMINI.md", "AGENTS.md")):
            self.assertIn(target, (ROOT / name).read_text(encoding="utf-8"))
        common = (ROOT / "docs/collaboration.md").read_text(encoding="utf-8")
        for word in ("확인: C-", "답변: C-", "답변: Q-"):
            self.assertIn(word, common)
        self.assertIn("확인: C-", TEXT)

    def test_faults_are_fixed_without_an_order_and_the_principles_have_one_source(self):
        common = (ROOT / "docs/collaboration.md").read_text(encoding="utf-8")
        rule = (ROOT / ".claude/rules/problem-solving.md").read_text(encoding="utf-8")
        for title in ("장애를 빨리 푸는 순서", "상태와 결론을 정확히 남기는 원칙"):
            self.assertIn(f"## {title}\n", common)
            for text in (TEXT, rule):
                self.assertIn(title, text)


if __name__ == "__main__":
    unittest.main()
