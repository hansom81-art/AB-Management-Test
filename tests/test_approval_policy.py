"""Keeps the approval rules (problem-solving.md section 6) in one consistent place."""
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
RULE = ROOT / ".claude/rules/problem-solving.md"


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
        files = [*ROOT.glob(".claude/rules/*.md"), *ROOT.glob("docs/*.md")]
        old = [f.name for f in files
               if re.search(r"비용[^.\n]{0,8}, ?권한 확대, ?민감자료", f.read_text(encoding="utf-8"))]
        self.assertEqual(old, [])


if __name__ == "__main__":
    unittest.main()
