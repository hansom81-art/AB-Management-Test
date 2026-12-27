"""The workflow that makes NEXUS's state file (#205). Its commands run here against a stand-in for `gh`."""
import json
import os
import pathlib
import re
import subprocess
import tempfile
import textwrap
import unittest

ROOT = pathlib.Path(__file__).parents[1]
TEXT = (ROOT / ".github/workflows/nexus-status.yml").read_text()
READ, PUBLISH = TEXT.split("\n  publish:\n")
FAKE = """#!/usr/bin/env python3
import json, os, sys
args, sent = sys.argv[1:], None
if "--input" in args: sent = json.load(sys.stdin)
with open("calls", "a") as log: log.write(json.dumps([args, sent]) + "\\n")
if "PATCH" in args and os.environ.get("NEW"): sys.exit(1)
if "--jq" in args: print("a" * 40)
"""


class NexusStatus(unittest.TestCase):
    def test_code_never_runs_with_the_right_to_write(self):
        self.assertIn("\npermissions: {}\n", TEXT)
        self.assertNotIn("write", READ.split("jobs:")[1])
        self.assertEqual(re.findall(r"(\w+): write", PUBLISH), ["contents"])
        self.assertNotRegex(PUBLISH, r"checkout|node |python|scripts/")
        self.assertNotIn("pull_request", TEXT.split("permissions: {}")[0])  # a PR's own version must not run
        self.assertNotRegex(TEXT, r"run:.*\$\{\{")

    def test_one_commit_replaces_the_last(self):
        script = textwrap.dedent(PUBLISH.split("run: |\n")[1].split("        shell:")[0])
        for new in ("", "1"):
            with tempfile.TemporaryDirectory() as place:
                box = pathlib.Path(place)
                (box / "gh").write_text(FAKE)
                (box / "gh").chmod(0o755)
                (box / "nexus.json").write_text('{"제목": "가"}\n')
                subprocess.run(["bash", "-eo", "pipefail", "-c", script], cwd=box, check=True,
                               env={**os.environ, "PATH": f"{box}:{os.environ['PATH']}", "NEW": new, "GITHUB_REPOSITORY": "o/r"})
                calls = [json.loads(line) for line in (box / "calls").read_text().splitlines()]
            self.assertEqual(calls[0][1]["content"], '{"제목": "가"}\n')
            self.assertEqual(calls[2][1]["parents"], [])
            self.assertEqual(len(calls), 5 if new else 4)
            for args, _ in calls[3:]:
                self.assertRegex(" ".join(args), r"heads/nexus-status")


if __name__ == "__main__":
    unittest.main()
