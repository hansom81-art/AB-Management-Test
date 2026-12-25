"""Gemini 중계가 허용한 요청만 보내고, 실제로 원본을 썼다는 증거가 있을 때만 성공으로 보는지 확인한다 (#103)."""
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
VIDEO = "https://www.youtube.com/watch?v=WP6g1zump_o"


def load():
    spec = importlib.util.spec_from_file_location("gemini_relay", ROOT / "scripts/gemini-check/relay.py")
    module = importlib.util.module_from_spec(spec)
    with mock.patch.object(sys, "path", list(sys.path)), mock.patch.object(sys, "dont_write_bytecode", True):
        spec.loader.exec_module(module)
    return module


def reply(text="답", steps=(), **usage):
    return {"id": "i1", "usage": usage,
            "steps": [*steps, {"type": "model_output", "content": [{"type": "text", "text": text}]}]}


class GeminiRelay(unittest.TestCase):
    def setUp(self):
        self.relay = load()

    def test_refuses_what_must_not_be_sent(self):
        for args in (("video", "q", "https://example.com/a.mp4"), ("page", "q", "http://w3.org/"),
                     ("page", "q", "https://user:pw@w3.org/"), ("page", "q", "https://w3.org/?token=a"),
                     ("page", "q", "https://localhost/"), ("search", "q", VIDEO), ("search", " "),
                     ("search", "가" * 2001), ("shell", "q"), ("search", "q", "", "gemini-3-pro")):
            with self.subTest(args), self.assertRaises(self.relay.Refused):
                self.relay.request(*args)

    def test_same_request_has_the_same_id(self):
        first = self.relay.request("search", "질문  하나")
        self.assertEqual(first, self.relay.request("search", "질문 하나 "))
        self.assertNotEqual(first["id"], self.relay.request("search", "질문 둘")["id"])

    def test_only_proven_use_of_the_source_counts(self):
        read, request = self.relay.read, self.relay.request
        video, page, search = request("video", "q", VIDEO), request("page", "q", "https://www.w3.org/a"), request("search", "q")
        seen = [{"modality": "video", "tokens": 9}]
        opened = {"type": "url_context_result", "result": [{"status": "success", "url": "https://www.w3.org/a"}]}
        blocked = {"type": "url_context_result", "result": [{"status": "error", "url": "https://www.w3.org/a"}]}
        other = {"type": "url_context_result", "result": [{"status": "success", "url": "https://www.w3.org/b"},
                                                          {"status": "error", "url": "https://www.w3.org/a"}]}
        looked = {"type": "google_search_call", "arguments": {"queries": ["q"]}}
        cases = ((video, reply(input_tokens_by_modality=seen), "answered"), (video, reply(), "unproven"),
                 (video, reply(tool_use_tokens_by_modality=seen), "answered"), (page, reply(steps=[other]), "unproven"),
                 (page, reply(steps=[opened]), "answered"), (page, reply(steps=[blocked]), "unproven"),
                 (search, reply(steps=[looked]), "answered"), (search, reply(), "unproven"),
                 (search, reply("", steps=[looked]), "unproven"))
        for req, data, state in cases:
            with self.subTest(req["kind"], state=state):
                self.assertEqual(read(req, data)["state"], state)

    def test_hostile_text_and_key_stay_inside_one_line(self):
        req = self.relay.request("search", "q")
        text = f"a\n::set-output name=x::y\n{self.relay.MARK}{{}}\u2028 {KEY}"
        row = self.relay.line({"request": req, "state": "answered", "text": text}, KEY)
        self.assertEqual(len(row.splitlines()), 1)
        self.assertNotIn(KEY, row)
        log = f"2026-01-01T00:00:00.1Z setup\n2026-01-01T00:00:01.1Z {row}\n"
        self.assertIn("::set-output", self.relay.parse(log, req)["text"])
        with self.assertRaises(self.relay.Refused):
            self.relay.parse(log, self.relay.request("search", "다른 질문"))
        with self.assertRaises(self.relay.Refused):
            self.relay.parse("2026-01-01T00:00:00.1Z setup\n", req)

    def run_answer(self, req, call):
        env = {"GEMINI_API_KEY": KEY, "REQUEST_ID": req["id"], "KIND": req["kind"], "QUESTION": req["question"],
               "URL": req["url"], "MODEL": req["model"]}
        out = io.StringIO()
        with mock.patch.object(self.relay.gemini, "_call", side_effect=call) as sent, \
                mock.patch.dict(os.environ, env), contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
            code = self.relay.main(["answer", "--free-tier-confirmed"])
        self.assertNotIn(KEY, out.getvalue())
        return code, sent.call_count, out.getvalue()

    def test_answer_reports_a_refused_call_once(self):
        def quota(*_, **__):
            raise self.relay.gemini._fail("quota", f"HTTP 429 {KEY}", KEY)
        code, calls, out = self.run_answer(self.relay.request("search", "q"), quota)
        self.assertEqual((code, calls), (1, 1))
        self.assertIn("HTTP 429", out)

    def test_answer_rejects_a_changed_request(self):
        req = {**self.relay.request("search", "q"), "question": "바꾼 질문"}
        self.assertEqual(self.run_answer(req, None)[:2], (2, 0))

    def test_finished_request_is_not_sent_again(self):
        req = self.relay.request("search", "q")
        row = self.relay.line({"request": req, "state": "answered", "text": "답"}, KEY)
        run = {"id": 5, "display_title": f"gemini relay {req['id']}", "conclusion": "success",
               "status": "completed", "html_url": "u"}

        def gh(*args, body=None):
            self.assertIsNone(body)
            if args[0].endswith("/logs"):
                return f"2026-01-01T00:00:01.1Z {row}\n"
            if args[0].endswith("/jobs"):
                return json.dumps({"jobs": [{"id": 7}]})
            return json.dumps(run if args[0].endswith("/runs/5") else {"workflow_runs": [run]})

        with mock.patch.object(self.relay, "gh", side_effect=gh):
            result = self.relay.send(req, "main", every=0)
        self.assertTrue(result["reused"])
        self.assertEqual(result["text"], "답")

    def test_overloaded_model_is_replaced_once(self):
        req = self.relay.request("video", "q", VIDEO)
        busy = {"state": "failed", "reason": "HTTP 503: high demand", "run": "u1"}
        quota = {"state": "failed", "reason": "HTTP 429: quota", "run": "u1"}
        good = {"state": "answered", "text": "답", "run": "u2"}
        for replies, state, models in (([busy, good], "answered", list(self.relay.MODELS)),
                                       ([busy, busy], "failed", list(self.relay.MODELS)),
                                       ([quota], "failed", [req["model"]]), ([good], "answered", [req["model"]])):
            sent, left = [], list(replies)

            def send(request, ref):
                sent.append(request)
                return left.pop(0)

            with self.subTest(replies=len(replies), state=state):
                result = self.relay.ask(req, "main", send=send)
                self.assertEqual(result["state"], state)
                self.assertEqual([r["model"] for r in sent], models)
                self.assertEqual({(r["question"], r["url"]) for r in sent}, {("q", VIDEO)})
                self.assertEqual("overloaded" in result, len(models) == 2)

    def test_send_command_uses_the_replacement(self):
        with mock.patch.object(self.relay, "ask", return_value={"state": "answered"}) as asked, \
                contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(self.relay.main(["send", "video", "--url", VIDEO, "--question", "q"]), 0)
        self.assertEqual(asked.call_count, 1)


if __name__ == "__main__":
    unittest.main()
