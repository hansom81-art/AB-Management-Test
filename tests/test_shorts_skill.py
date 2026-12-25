"""shorts 스킬이 안내하는 명령이 Gemini에 링크만 보내는지 가짜 응답으로 확인한다 (#85)."""
import contextlib
import io
import json
import os
import re
import shlex
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
SKILL = ROOT / ".claude/skills/shorts/SKILL.md"
SCRIPTS = ROOT / ".claude/skills/watch/scripts"
LINK = "https://m.youtube.com/shorts/abcdefghijk"


class ShortsSkill(unittest.TestCase):
    def command(self):
        line = re.search(r"GEMINI_API_KEY=network-secret python3 (\S+watch\.py .*)", SKILL.read_text(encoding="utf-8")).group(1)
        path, *args = shlex.split(line.replace("<링크>", LINK))
        self.assertTrue((ROOT / path).is_file())
        return args

    def run_watch(self, key):
        with mock.patch.object(sys, "path", [str(SCRIPTS), *sys.path]), \
                mock.patch.object(sys, "dont_write_bytecode", True), tempfile.TemporaryDirectory() as home:
            import gemini
            import watch
            answer = json.dumps({"steps": [{"type": "model_output", "content": [
                {"type": "text", "text": "가짜 분석 00:03"}]}]}).encode()
            out = io.StringIO()
            env = {"HOME": home, "PATH": os.environ["PATH"], **({"GEMINI_API_KEY": key} if key else {})}
            with mock.patch.dict(os.environ, env, clear=True), \
                    mock.patch.object(gemini, "_call", return_value=(200, {}, answer)) as call, \
                    mock.patch.object(sys, "argv", ["watch.py", *self.command(), "--out-dir", home]), \
                    contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
                try:
                    watch.main()
                except (SystemExit, watch.ConfigError):
                    pass
            return call, out.getvalue()

    def test_documented_command_sends_only_the_link_and_question(self):
        call, output = self.run_watch("fake-key")
        self.assertIn("가짜 분석", output)
        self.assertNotIn("fake-key", output)
        self.assertEqual(call.call_count, 1)
        sent = json.loads(call.call_args.kwargs["data"])["input"]
        self.assertEqual([part["type"] for part in sent], ["video", "text"])
        self.assertIn("abcdefghijk", sent[0]["uri"])

    def test_nothing_is_sent_without_a_key(self):
        call, _ = self.run_watch(None)
        call.assert_not_called()


if __name__ == "__main__":
    unittest.main()
