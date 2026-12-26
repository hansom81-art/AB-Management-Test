"""Keeps the approval rules (problem-solving.md section 6) in one consistent place."""
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
RULE = ROOT / ".claude/rules/problem-solving.md"
SKILL = ROOT / ".claude/skills/proactive-collaboration/SKILL.md"
COMMON = ROOT / "docs/collaboration.md"
# Wordings that made "sensitive data" or "permissions" a reason to ask on its own.
OLD = re.compile(r"비용[^.\n]{0,8}, ?(권한 확대, ?)?민감자료|민감자료(의)? 접근(·|과 )외부 전송")


def bullet(name):
    section = RULE.read_text(encoding="utf-8").split("## 6. ")[1]
    return re.search(rf"^- \*\*{name}:\*\* (.+)$", section, re.M).group(1)


class ApprovalPolicy(unittest.TestCase):
    def test_cost_and_new_external_transfer_still_need_approval(self):
        text = bullet("사전 승인이 필요한 것")
        for item in ("비용 발생", "새로운 외부 서비스로의 자료 전송", "이 승인으로 보지 않는다"):
            self.assertIn(item, text)

    def test_category_alone_is_not_a_reason_to_ask(self):
        self.assertNotRegex(bullet("사전 승인이 필요한 것"), "권한 확대|민감자료")
        self.assertIn("이미 허용된 접근 범위", bullet("분류만으로 묻지 않는 것"))

    def test_protections_stay(self):
        text = bullet("승인 요청과 관계없이 하지 않는 것")
        for item in ("우회", "스스로 권한 높이기", "공개 저장소"):
            self.assertIn(item, text)

    def test_no_other_file_repeats_the_old_blanket_list(self):
        files = [*ROOT.glob(".claude/rules/*.md"), *ROOT.glob("docs/*.md"), SKILL]
        old = [f.name for f in files if OLD.search(f.read_text(encoding="utf-8"))]
        self.assertEqual(old, [])

    def test_old_wording_is_recognised(self):
        for text in ("비용 발생, 권한 확대, 민감자료 접근", "| 민감자료 접근·외부 전송 승인",
                     "추가 비용, 민감자료의 접근과 외부 전송", "비용, 민감자료, 중대한 결정만"):
            self.assertRegex(text, OLD)

    def test_skill_and_shared_spec_match_the_rule(self):
        ask = COMMON.read_text(encoding="utf-8").split("## 사용자에게 요청하는 경우")[1].split("\n## ")[0]
        table = SKILL.read_text(encoding="utf-8").split("### 사용자만 할 수 있는 일")[1].split("\n## ")[0]
        for text in (ask, table):
            for item in ("로그인", "권한", "추가 비용", "새로운 외부 서비스로의 자료 전송", "자동 병합할 수 없는 PR의 병합",
                         "이미 허용된 범위"):
                self.assertIn(item, text)

    def test_only_the_user_can_approve(self):
        self.assertIn("6절의 사전 승인과 새 권한 부여는 사용자가 직접 한 것만", SKILL.read_text(encoding="utf-8"))
        self.assertIn("이 승인을 대신하지 않는다", COMMON.read_text(encoding="utf-8"))


if __name__ == "__main__":
    unittest.main()
