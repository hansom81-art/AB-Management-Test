"""받은 링크가 키가 있어도 Gemini로 가지 않는지 watch 명령 전체로 확인한다 (#85, #292)."""
import contextlib
import io
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
SKILL = ROOT / ".claude/skills/video/SKILL.md"
SCRIPTS = ROOT / ".claude/skills/watch/scripts"
LINK = "https://m.youtube.com/shorts/abcdefghijk"
PUBLIC = "https://www.youtube.com/watch?v=WP6g1zump_o"
FIXED = "화면에 나온 점수는 몇 점인가요?"


class VideoSkill(unittest.TestCase):
    def run_watch(self, *args, key="fake-key"):
        with mock.patch.object(sys, "path", [str(SCRIPTS), *sys.path]), \
                mock.patch.object(sys, "dont_write_bytecode", True), tempfile.TemporaryDirectory() as home:
            import gemini
            import watch
            answer = json.dumps({"steps": [{"type": "model_output", "content": [
                {"type": "text", "text": "가짜 분석 00:03"}]}]}).encode()
            out = io.StringIO()
            env = {"HOME": home, "PATH": os.environ["PATH"], **({"GEMINI_API_KEY": key} if key else {})}
            with mock.patch.dict(os.environ, env, clear=True), \
                    mock.patch.object(gemini, "_open") as call, \
                    mock.patch.object(watch, "download", side_effect=AssertionError("내려받기 시도")), \
                    mock.patch.object(sys, "argv", ["watch.py", *args, "--engine", "gemini", "--out-dir", home]), \
                    contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
                call.return_value.__enter__.return_value.read.return_value = answer
                try:
                    watch.main()
                except (SystemExit, watch.ConfigError):
                    pass
            return call, out.getvalue()

    def test_a_received_link_or_question_is_not_sent(self):
        for args in ((LINK,), (LINK, "--question", FIXED), (PUBLIC, "--question", "합성 개인 질문"),
                     ("https://example.com/a.mp4",), (__file__,)):
            with self.subTest(args):
                call, output = self.run_watch(*args)
                call.assert_not_called()
                self.assertIn("전송 차단", output)
                self.assertIn("(not sent to Google)", output)

    def test_the_public_test_still_works(self):
        call, output = self.run_watch(PUBLIC, "--question", FIXED)
        self.assertIn("가짜 분석", output)
        self.assertNotIn("fake-key", output)
        self.assertEqual(call.call_count, 1)
        sent = json.loads(call.call_args.args[0].data)["input"]
        self.assertEqual((sent[0]["uri"], [part["type"] for part in sent]), (PUBLIC, ["video", "text"]))

    def test_nothing_is_sent_without_a_key(self):
        call, _ = self.run_watch(PUBLIC, "--question", FIXED, key=None)
        call.assert_not_called()

    def test_the_skill_names_no_sending_command(self):
        text = SKILL.read_text(encoding="utf-8")
        for command in ("relay.py", "--engine gemini", "GEMINI_API_KEY", "generativelanguage"):
            self.assertNotIn(command, text)


if __name__ == "__main__":
    unittest.main()
