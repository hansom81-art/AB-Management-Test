"""Gemini 키 확인이 무료 등급 확인 전에는 응답 생성을 호출하지 않는지 확인한다 (#87)."""
import contextlib
import importlib.util
import io
import json
import os
import sys
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
KEY = "fake-secret-key"


def load():
    spec = importlib.util.spec_from_file_location("gemini_check", ROOT / "scripts/gemini-check/check.py")
    module = importlib.util.module_from_spec(spec)
    with mock.patch.object(sys, "path", list(sys.path)), mock.patch.object(sys, "dont_write_bytecode", True):
        spec.loader.exec_module(module)
    return module


class GeminiCheck(unittest.TestCase):
    def setUp(self):
        self.check = load()

    def run_check(self, *args, key=KEY, text="PONG", fail=None):
        urls = []

        def call(method, url, key, **_):
            urls.append(url)
            if fail and fail in url:
                raise self.check.gemini._fail("auth", f"HTTP 400: bad {key}", key)
            if "/models?" in url:
                body = {"models": [{"name": f"models/{self.check.MODEL}"}]}
            elif url.endswith(":countTokens"):
                body = {"totalTokens": 7}
            else:
                body = {"steps": [{"type": "model_output", "content": [{"type": "text", "text": text}]}]}
            return 200, {}, json.dumps(body).encode()

        out = io.StringIO()
        with mock.patch.object(self.check.gemini, "_call", side_effect=call), \
                mock.patch.dict(os.environ, {"GEMINI_API_KEY": key, "GITHUB_EVENT_NAME": ""}), contextlib.redirect_stdout(out):
            code = self.check.main(list(args))
        self.assertNotIn(KEY, out.getvalue())
        return code, urls, out.getvalue()

    def test_default_makes_only_unbilled_calls(self):
        code, urls, _ = self.run_check()
        self.assertEqual(code, 0)
        self.assertEqual(len(urls), 3)
        self.assertTrue(all("/models?" in u or u.endswith(":countTokens") for u in urls))

    def test_confirmed_run_generates_and_checks_the_answer(self):
        code, urls, _ = self.run_check("--free-tier-confirmed")
        self.assertEqual(code, 0)
        self.assertEqual(sum(u.endswith("/interactions") for u in urls), 2)

    def test_skip_video_generates_only_the_text(self):
        code, urls, _ = self.run_check("--free-tier-confirmed", "--skip-video")
        self.assertEqual(code, 0)
        self.assertEqual(sum(u.endswith("/interactions") for u in urls), 1)

    def test_wrong_answer_fails_before_the_video(self):
        code, urls, _ = self.run_check("--free-tier-confirmed", text="다른 말")
        self.assertEqual(code, 1)
        self.assertEqual(sum(u.endswith("/interactions") for u in urls), 1)

    def test_rejected_key_stops_and_is_not_printed(self):
        code, urls, output = self.run_check(fail="/models?")
        self.assertEqual((code, len(urls)), (1, 1))
        self.assertIn("HTTP 400", output)

    def test_missing_key_sends_nothing(self):
        self.assertEqual(self.run_check(key="")[:2], (1, []))


if __name__ == "__main__":
    unittest.main()
