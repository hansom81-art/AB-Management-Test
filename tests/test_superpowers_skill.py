"""Superpowers 저장소 사본이 고정 원본과 같고 계정 플러그인과 겹치지 않는지 확인한다 (#52)."""
import hashlib
import re
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SKILL = ROOT / ".claude/skills/superpowers"
# sha256 of the sorted "<sha256>  <path>" lines; docs/superpowers.md shows how to reproduce it.
PINNED = "abce8ce714269f00bd6a7eac4abb74c52ec2d4756594bcf26d61167b77608539"
LEFT_OUT = {"diagnosing-superpowers", "skill-name"}  # The second is a placeholder in an example.


class SuperpowersSkill(unittest.TestCase):
    def test_upstream_files_are_unmodified(self):
        files = [SKILL / "LICENSE", *(p for p in (SKILL / "skills").rglob("*") if p.is_file())]
        lines = sorted((p.relative_to(SKILL).as_posix(), hashlib.sha256(p.read_bytes()).hexdigest())
                       for p in files)
        listing = "".join(f"{digest}  {name}\n" for name, digest in lines)
        self.assertEqual(hashlib.sha256(listing.encode()).hexdigest(), PINNED)

    def test_is_a_plain_skill_beside_the_account_plugin(self):
        # A manifest would make this a plugin named superpowers: untrusted cloud sessions skip it,
        # and trusted terminals would load it instead of the account's copy.
        self.assertFalse((SKILL / ".claude-plugin").exists())
        self.assertFalse((SKILL / "hooks").exists())
        text = (SKILL / "SKILL.md").read_text(encoding="utf-8")
        self.assertRegex(text, r"\A---\nname: superpowers\ndescription: ")
        self.assertIn("Never use both", text)
        others = [p.parent.name for p in (ROOT / ".claude/skills").glob("*/SKILL.md")]
        self.assertEqual(others.count("superpowers"), 1)

    def test_every_skill_reference_resolves(self):
        names = {n for p in (SKILL / "skills").rglob("*.md")
                 for n in re.findall(r"superpowers:([a-z]+(?:-[a-z]+)*)", p.read_text(encoding="utf-8"))}
        self.assertIn("systematic-debugging", names)
        for name in names - LEFT_OUT:
            self.assertTrue((SKILL / "skills" / name / "SKILL.md").is_file(), name)

    def test_rule_prefers_the_plugin_and_names_the_copy(self):
        text = (ROOT / ".claude/rules/superpowers.md").read_text(encoding="utf-8")
        self.assertLess(text.index("superpowers:using-superpowers"), text.index("`superpowers` 스킬"))

    def test_plan_scripts_run_from_the_copy(self):
        with tempfile.TemporaryDirectory() as tmp:
            git = ["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid"]
            subprocess.run([*git, "init", "-q"], cwd=tmp, check=True)
            subprocess.run([*git, "commit", "-q", "--allow-empty", "-m", "a"], cwd=tmp, check=True)
            (Path(tmp) / "p.md").write_text("# Plan\n\n### Task 1: A\nhello\n\n### Task 2: B\nbye\n")
            subprocess.run(["bash", str(SKILL / "skills/executing-plans/scripts/task-start"), "p.md", "1"],
                           cwd=tmp, check=True, capture_output=True)
            brief = (Path(tmp) / ".superpowers/sdd/p/task-1-brief.md").read_text()
            self.assertIn("hello", brief)
            self.assertNotIn("bye", brief)


if __name__ == "__main__":
    unittest.main()
