"""토큰 관리 스킬의 명령과 사용량 읽기를 확인한다 (#125). 외부 호출은 하지 않는다."""
import contextlib
import io
import json
import os
import re
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts/agent-run"))
import usage  # noqa: E402

SKILL = (ROOT / ".claude/skills/token-manager/SKILL.md").read_text(encoding="utf-8")


def reply(mid, model="m", **tokens):
    return json.dumps({"type": "assistant", "message": {"id": mid, "model": model, "usage": tokens}})


def limits(five, seven, status="allowed"):
    return json.dumps({"type": "rate_limit_event", "rate_limit_info": {"unifiedWindows": {
        "five_hour": {"utilization": five, "resetsAt": 1, "status": status},
        "seven_day": {"utilization": seven, "resetsAt": 2, "status": "allowed"}}}})


class Usage(unittest.TestCase):
    def test_repeated_blocks_of_one_response_count_once_and_subagents_are_added(self):
        with tempfile.TemporaryDirectory() as home:
            folder = Path(home, "projects", "p")
            (folder / "S1/subagents").mkdir(parents=True)
            (folder / "S1.jsonl").write_text("\n".join([
                reply("a", input_tokens=2, output_tokens=1), reply("a", input_tokens=2, output_tokens=9),
                "broken", '"text"', json.dumps({"type": "user", "message": {"content": "x"}}),
                reply("b", cache_read_input_tokens=100, cache_creation_input_tokens=5)]), encoding="utf-8")
            (folder / "S1/subagents/x.jsonl").write_text(reply("c", "small", output_tokens=7), encoding="utf-8")
            (folder / "S2.jsonl").write_text(reply("d", output_tokens=999), encoding="utf-8")
            self.assertEqual(usage.session_tokens(Path(home), "S1"), {
                "m": {"requests": 2, "input": 2, "cache_write": 5, "cache_read": 100, "output": 9},
                "small": {"requests": 1, "input": 0, "cache_write": 0, "cache_read": 0, "output": 7}})
            self.assertIsNone(usage.session_tokens(Path(home), "none"))

    def test_checkpoint_follows_only_reported_limits(self):
        for line, expected in ((limits(.4, .76), False), (limits(.4, .9), True),
                               (limits(.1, .1, "rejected"), True), ("{}", None)):
            self.assertIs(usage.near(usage.read_limits([line])), expected)

    def test_limits_are_asked_only_on_request_and_never_guessed(self):
        def run(*args, **kwargs):
            out = io.StringIO()
            with mock.patch.dict(os.environ, {"CCR_TRIGGER_ISSUE_NUMBER": "1"}), \
                    mock.patch.object(usage.subprocess, "run", **kwargs) as call, contextlib.redirect_stdout(out):
                usage.main(list(args))
            return call, json.loads(out.getvalue())

        call, out = run()
        call.assert_not_called()
        self.assertNotIn("limits", out)
        call, out = run("--limits", side_effect=subprocess.TimeoutExpired("claude", 90))
        self.assertEqual((out["limits"], out["checkpoint"]), (None, None))
        # The probe must not look like an issue session, which would claim the issue.
        self.assertNotIn("CCR_TRIGGER_ISSUE_NUMBER", call.call_args.kwargs["env"])


class Skill(unittest.TestCase):
    def test_every_command_is_accepted_by_the_real_parser(self):
        found = re.findall(r"^python3 scripts/agent-run/usage\.py ?(.*)$", SKILL, re.M)
        self.assertEqual(found, ["", "--limits"])
        with mock.patch.object(usage, "probe", return_value=None), contextlib.redirect_stdout(io.StringIO()):
            for line in found:
                self.assertEqual(usage.main(line.split()), 0)

    def test_rejected_tools_are_not_installed_by_the_repository(self):
        files = [".claude/settings.json", *(str(p.relative_to(ROOT)) for p in (ROOT / ".claude/hooks").iterdir())]
        for name in files:
            self.assertNotRegex((ROOT / name).read_text(encoding="utf-8"), r"context-mode|\brtk\b")
        self.assertIn("docs/token-optimization.md", SKILL)
        self.assertTrue((ROOT / "docs/token-optimization.md").is_file())


if __name__ == "__main__":
    unittest.main()
