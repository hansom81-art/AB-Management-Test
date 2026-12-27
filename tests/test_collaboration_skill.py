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

    def test_chat_sessions_have_a_procedure_and_its_links_work(self):
        common = (ROOT / "docs/collaboration.md").read_text(encoding="utf-8")
        self.assertIn("(chat-session.md)", common)
        chat = (ROOT / "docs/chat-session.md").read_text(encoding="utf-8")
        for name, anchor in re.findall(r"\]\(([\w-]+\.md)#?([^)]*)\)", chat):
            text = (ROOT / "docs" / name).read_text(encoding="utf-8")
            slugs = {h.strip().lower().replace(" ", "-") for h in re.findall(r"^#+ (.+)$", text, re.M)}
            with self.subTest(link=name + "#" + anchor):
                self.assertTrue(not anchor or anchor in slugs)

    def test_faults_are_fixed_without_an_order_and_the_principles_have_one_source(self):
        common = (ROOT / "docs/collaboration.md").read_text(encoding="utf-8")
        rule = (ROOT / ".claude/rules/problem-solving.md").read_text(encoding="utf-8")
        for title in ("장애를 빨리 푸는 순서", "상태와 결론을 정확히 남기는 원칙"):
            self.assertIn(f"## {title}\n", common)
            for text in (TEXT, rule):
                self.assertIn(title, text)

    def test_what_can_be_measured_is_not_reported_as_unverified(self):
        # Without this text 5 of 5 fresh sessions finished with a risk they could have measured (#127).
        end = TEXT.split("## 끝내기 전에\n")[1]
        self.assertIn('"미검증을 적기 전에"를 거친 것만', end)
        rule = end.split("### 미검증을 적기 전에\n")[1]
        for words in ("잴 수 있으면 남은 작업이다", "잴 수 없으면", "자주 껐다 켜기"):
            self.assertIn(words, rule)
        common = (ROOT / "docs/collaboration.md").read_text(encoding="utf-8")
        self.assertIn('"미검증"은 할 일이지 면책이 아니다', common)

    def test_every_ai_reaches_the_long_term_vision_and_it_grants_nothing(self):
        vision = (ROOT / "docs/vision.md").read_text(encoding="utf-8")
        common = (ROOT / "docs/collaboration.md").read_text(encoding="utf-8")
        rule = (ROOT / ".claude/rules/problem-solving.md").read_text(encoding="utf-8")
        self.assertIn("[vision.md](vision.md)", common)
        self.assertIn("`docs/vision.md`", rule)
        self.assertIn("이 문서는 방향이며 승인이 아니다", vision)
        for text in (common, rule):
            self.assertRegex(text, r"(목표|비전)[은는] 공개, 판매, 결제.*승인이 아니다")
        for section in re.findall(r'`docs/vision\.md`[^"\n]*"([^"]+)"', rule):
            self.assertIn(f"## {section}\n", vision)
        stages = re.findall(r"^\| \d \| \*\*(.+?)\*\*", vision, re.M)
        self.assertEqual(stages, ["AI 지휘 인프라", "지식 축적", "제품화", "글로벌 배포", "수익 창출"])
        for target in re.findall(r"\]\(([\w-]+\.md)\)", vision):
            self.assertTrue((ROOT / "docs" / target).is_file(), target)


if __name__ == "__main__":
    unittest.main()
