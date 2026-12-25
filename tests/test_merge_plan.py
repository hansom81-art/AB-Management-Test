import pathlib
import subprocess
import sys
import tempfile
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).parents[1] / "scripts" / "agent-run"))
import merge_plan  # noqa: E402


class MergePlanTest(unittest.TestCase):
    def test_pr_91_is_split_and_only_the_workflow_waits(self):
        got = merge_plan.plan([".github/workflows/gemini-check.yml", "docs/video.md",
                               "scripts/gemini-check/check.py", "tests/test_gemini_check.py"])
        self.assertEqual(got["decision"], "split")
        self.assertEqual(got["approval"], [".github/workflows/gemini-check.yml"])
        self.assertEqual(len(got["ordinary"]), 3)

    def test_unmixed_changes_are_not_split(self):
        self.assertEqual(merge_plan.plan(["docs/a.md"])["decision"], "auto")
        self.assertEqual(merge_plan.plan([".claude/settings.json"])["decision"], "approval")
        self.assertEqual(merge_plan.plan([])["decision"], "none")

    def test_moving_a_protected_file_still_needs_approval(self):
        with tempfile.TemporaryDirectory() as root:
            def git(*args):
                subprocess.run(["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid",
                                "-c", "commit.gpgsign=false", *args],
                               cwd=root, check=True, capture_output=True)
            git("init", "-b", "main")
            hook = pathlib.Path(root, ".claude/hooks/a.sh")
            hook.parent.mkdir(parents=True)
            hook.write_text("echo\n" * 9)
            git("add", ".")
            git("commit", "-m", "a")
            git("checkout", "-b", "work")
            git("mv", ".claude/hooks/a.sh", "옮김.sh")
            git("commit", "-m", "b")
            got = merge_plan.plan(merge_plan.changed("main", root))
        self.assertEqual(got["approval"], [".claude/hooks/a.sh"])
        self.assertEqual(got["ordinary"], ["옮김.sh"])


if __name__ == "__main__":
    unittest.main()
