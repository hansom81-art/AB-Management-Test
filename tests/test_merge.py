import copy
import pathlib
import subprocess
import sys
import unittest
from unittest import mock

sys.path.insert(0, str(pathlib.Path(__file__).parents[1] / "scripts" / "agent-run"))
import agent_run as ar  # noqa: E402
import merge  # noqa: E402

PR = {"state": "open", "draft": False, "user": {"login": "owner"}, "mergeable": True,
      "changed_files": 1, "base": {"ref": "main"},
      "head": {"ref": "claude/x", "sha": "abc", "repo": {"full_name": "owner/repo"}}}


class FakeGitHub:
    owner, repo = "owner", "owner/repo"

    def __init__(self):
        self.pr, self.files, self.merged = copy.deepcopy(PR), [{"filename": "docs/a.md"}], None
        self.runs = [{"path": ar.VERIFY, "status": "completed", "conclusion": "success"}]

    def pages(self, path):
        return iter(self.files)

    def call(self, path, method="GET", body=None):
        if method == "PUT":
            self.merged = body
            return {"merged": True, "sha": "m"}
        return {"workflow_runs": self.runs} if path.startswith("actions/") else self.pr


class MergeTest(unittest.TestCase):
    def setUp(self):
        self.gh = FakeGitHub()
        rules = mock.patch.object(merge, "compare", return_value=([], []))
        self.compare = rules.start()
        self.addCleanup(rules.stop)
        run = mock.patch.object(merge, "git", return_value="base")
        self.git = run.start()
        self.addCleanup(run.stop)

    def go(self):
        return merge.merge(self.gh, 1, "claude/x", "abc", tries=2, wait=0)

    def refused(self):
        with self.assertRaises(ar.RunError):
            self.go()
        self.assertIsNone(self.gh.merged)

    def test_verified_pr_is_merged_at_the_checked_commit(self):
        self.assertTrue(self.go()["merged"])
        self.assertEqual(self.gh.merged["sha"], "abc")

    def test_unverified_pr_is_not_merged(self):
        for runs in ([], [{"path": ar.VERIFY, "status": "in_progress", "conclusion": None}],
                     [{"path": ar.VERIFY, "status": "completed", "conclusion": "failure"}],
                     [{"path": "other.yml", "status": "completed", "conclusion": "success"}]):
            self.gh.runs = runs
            self.refused()

    def test_other_prs_are_not_merged(self):
        for key, value in (("state", "closed"), ("draft", True), ("mergeable", False),
                           ("mergeable", None), ("base", {"ref": "dev"}),
                           ("user", {"login": "stranger"}),
                           ("head", {**PR["head"], "sha": "new"}),
                           ("head", {**PR["head"], "ref": "claude/y"}),
                           ("head", {**PR["head"], "repo": {"full_name": "fork/repo"}})):
            self.gh.pr = {**copy.deepcopy(PR), key: value}
            self.refused()

    def test_sensitive_files_wait_for_the_user(self):
        for name in (".github/workflows/a.yml", ".claude/settings.json", ".claude/hooks/a.sh",
                     "scripts/agent-run/merge.py", "scripts/agent-run/approval.py"):
            self.gh.files = [{"filename": name}]
            self.refused()
            self.gh.files = [{"filename": "docs/moved", "previous_filename": name}]
            self.refused()
        self.gh.files = []
        self.refused()

    def test_a_pr_that_changes_the_approval_rules_waits_for_the_user(self):  # PR #99 (#126)
        self.compare.return_value = ([".claude/rules/problem-solving.md"], [])
        self.refused()
        self.compare.assert_called_with({"docs/a.md"}, "base", head="abc")

    def test_rules_that_cannot_be_compared_are_not_merged(self):
        self.git.side_effect = subprocess.CalledProcessError(1, "git", stderr="offline")
        self.refused()


if __name__ == "__main__":
    unittest.main()
