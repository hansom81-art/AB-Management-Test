"""무료 API와 공개 기록에는 정해진 공개 시험 자료만 나가는지, 네트워크 직전까지 가짜 연결로 확인한다 (#292).

실제 호출은 하지 않는다. 주소와 질문은 모두 지어낸 것이다.
"""
import contextlib
import email.message
import importlib.util
import io
import json
import os
import re
import sys
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
WATCH = ROOT / ".claude/skills/watch/scripts"
APP = ROOT / "prototypes/video-knowledge-archive"
sys.dont_write_bytecode = True
for folder in (APP, ROOT / "scripts/gemini-check", WATCH):
    if str(folder) not in sys.path:
        sys.path.insert(0, str(folder))
import archive  # noqa: E402
import evidence  # noqa: E402
import gemini_relay  # noqa: E402

relay, gemini, boundary = gemini_relay.actions, gemini_relay.actions.gemini, gemini_relay.actions.boundary
import whisper  # noqa: E402

spec = importlib.util.spec_from_file_location("gemini_check_boundary", ROOT / "scripts/gemini-check/check.py")
check = importlib.util.module_from_spec(spec)
spec.loader.exec_module(check)

KEY = "fake-secret-key"
PUBLIC = "https://www.youtube.com/watch?v=WP6g1zump_o"
FIXED = "화면에 나온 점수는 몇 점인가요?"
SECRET = "합성환자 홍길동의 검사 결과를 설명해 줘"
UNKNOWN = ("https://www.youtube.com/watch?v=PRIVATE0000", "https://www.youtube.com/watch?v=UNLISTED000",
           "https://youtu.be/WP6g1zump_o", "https://www.youtube.com/shorts/WP6g1zump_o", "https://m.youtube.com/watch?v=WP6g1zump_o",
           PUBLIC + "&list=PLprivate", PUBLIC + "#x", PUBLIC + " ", PUBLIC.replace("https", "http"),
           "https://www.youtube.com/redirect?q=" + PUBLIC, "https://example.com/?next=" + PUBLIC, "", None)


class Network:
    """Stands in for the last step before the socket and keeps what would have left."""

    def __init__(self):
        self.sent = []

    def __call__(self, request, timeout=None):
        self.sent.append(request)
        reply = mock.MagicMock(status=200, headers=email.message.Message())
        reply.__enter__.return_value = reply
        reply.read.return_value = json.dumps({"usage": {"input_tokens_by_modality": [{"modality": "video", "tokens": 9}]}, "steps": [
            {"type": "model_output", "content": [{"type": "text", "text": "가짜 답"}]}]}).encode()
        return reply


class Boundary(unittest.TestCase):
    def setUp(self):
        self.net = Network()
        for patch in (mock.patch.object(gemini, "_open", self.net),
                      mock.patch.object(whisper, "urlopen", self.net),
                      mock.patch.object(relay, "gh", side_effect=AssertionError("공개 기록으로 나감"))):
            patch.start()
            self.addCleanup(patch.stop)

    def blocked(self, call, *args, **kwargs):
        with self.assertRaises((boundary.Blocked, relay.Refused)) as stopped:
            call(*args, **kwargs)
        self.assertEqual(self.net.sent, [])
        for private in ("PRIVATE", "UNLISTED", "홍길동"):
            self.assertNotIn(private, str(stopped.exception))

    def test_watch_asks_only_about_the_public_tests(self):
        for url in UNKNOWN:
            with self.subTest(url):
                self.blocked(gemini.ask, {"uri": url}, FIXED, model="gemini-3.7-flash", key=KEY)
        for question in (SECRET, FIXED + " " + SECRET, SECRET + FIXED, FIXED + boundary.PROMPT_SUFFIX + SECRET):
            with self.subTest(question):
                self.blocked(gemini.ask, {"uri": PUBLIC}, question, model="gemini-3.7-flash", key=KEY)
        for question in (FIXED, None):
            gemini.ask({"uri": PUBLIC}, question, model="gemini-3.7-flash", key=KEY, clip=(0, 9.5))
        self.assertEqual(len(self.net.sent), 2)

    def test_a_file_is_never_uploaded(self):
        with tempfile.TemporaryDirectory() as tmp:
            file = Path(tmp) / "synthetic.mp4"
            file.write_bytes(b"synthetic")
            self.blocked(gemini.upload_file, file, KEY)
            for backend in ("groq", "openai"):
                self.blocked(whisper._transcribe_file, backend, KEY, file)

    def test_the_last_step_refuses_what_it_does_not_know(self):
        url, text = gemini.INTERACTIONS, {"type": "text", "text": FIXED}
        video = {"type": "video", "uri": PUBLIC, "processing": "agentic"}
        good = {"model": "gemini-3.7-flash", "input": [video, text]}
        bodies = [{**good, "system_instruction": SECRET}, {**good, "store": True}, {**good, "tools": [{"type": "google_search"}]},
                  {**good, "input": [video, {**text, "note": SECRET}]}, {**good, "input": SECRET}, {**good, "input": []},
                  {**good, "input": [{**video, "processing": {"type": SECRET}}, text]}, {**good, "model": SECRET}, [good],
                  {**good, "input": [{"type": "audio", "data": "x"}]}, {**good, "tools": [{"type": "url_context"}]}]
        for body in bodies:
            with self.subTest(body=body):
                self.blocked(gemini._call, "POST", url, KEY, data=json.dumps(body).encode())
        data = json.dumps(good).encode()
        for method, address, sent, headers in (
                ("POST", "https://example.com/v1beta/interactions", data, None), ("POST", url + "?x=" + SECRET, data, None),
                ("GET", f"{gemini.API}/v1beta/files/1", None, None), ("GET", f"{gemini.API}/v1beta/models?pageSize=1&q=x", None, None),
                ("DELETE", f"{gemini.API}/v1beta/files/1", None, None), ("POST", url, b"{", None), ("POST", url, None, None),
                ("POST", url, data, {"X-Note": SECRET})):
            with self.subTest(method=method, address=address):
                self.blocked(gemini._call, method, address, KEY, data=sent, headers=headers)
        gemini._call("POST", url, KEY, data=data)
        self.assertEqual(len(self.net.sent), 1)

    def test_the_relay_stops_before_the_public_log(self):
        page = sorted(boundary.PAGES)[0]
        bad = [("video", FIXED, url) for url in UNKNOWN[:7]] + [("sound", SECRET, PUBLIC), ("clip:0-9", SECRET, PUBLIC), ("search", FIXED, ""),
               ("page", SECRET, page), ("page", boundary.PAGE_QUESTION, "https://example.com/my-page")]
        for kind, question, url in bad:
            with self.subTest(kind=kind, url=url):
                try:
                    req = relay.request(kind, question, url)
                except relay.Refused:
                    continue  # Refused even earlier.
                self.blocked(relay.send, req, "main")
                self.assertEqual(relay.answer(req, KEY)["state"], "failed")
                self.assertEqual(self.net.sent, [])

    def test_a_failed_relay_does_not_open_another_way(self):
        """503이면 다른 모델로 넘어가는 분기도 같은 검사를 거친다."""
        req, tried = relay.request("video", SECRET, PUBLIC), []

        def busy_then_real(request, ref):
            tried.append(request["model"])
            return {"state": "failed", "reason": "HTTP 503", "run": "u"} if len(tried) == 1 else relay.send(request, ref)
        self.blocked(relay.ask, req, "main", send=busy_then_real)
        self.assertEqual(tried, list(relay.MODELS))
        self.blocked(relay.verify, UNKNOWN[0], "00:05", "합성 문구", "main")

    def test_the_actions_side_refuses_without_repeating_the_question(self):
        req = relay.request("video", SECRET, UNKNOWN[0])
        env = {"GEMINI_API_KEY": KEY, "REQUEST_ID": req["id"], "KIND": req["kind"], "QUESTION": SECRET, "URL": req["url"], "MODEL": req["model"]}
        out = io.StringIO()
        with mock.patch.dict(os.environ, env), contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
            self.assertEqual(relay.main(["answer", "--free-tier-confirmed"]), 2)
        self.assertEqual(self.net.sent, [])
        self.assertNotIn("홍길동", out.getvalue())
        self.assertNotIn(req["url"], out.getvalue())

    def test_what_is_listed_still_passes_every_step(self):
        cases = [("video", FIXED, PUBLIC), ("sound", evidence.SOUND, PUBLIC), ("clip:0-19", evidence.SPEECH, PUBLIC), ("clip:2-5", relay.BLIND, PUBLIC),
                 *(("page", boundary.PAGE_QUESTION, page) for page in sorted(boundary.PAGES))]
        for kind, question, url in cases:
            with self.subTest(kind=kind, url=url):
                req = relay.request(kind, question, url)
                relay.allowed(req)
                self.assertNotEqual(relay.answer(req, KEY)["state"], "failed")
        self.assertEqual(len(self.net.sent), len(cases))
        provider = gemini_relay.Direct()
        for question in (gemini_relay.QUESTION, gemini_relay.LENGTH, *(gemini_relay.ASKED + q for q in gemini_relay.PUBLIC_QUESTIONS)):
            self.assertEqual(provider.send(relay.request("video", question, PUBLIC), None)["state"], "answered")

    def test_lists_match_their_sources(self):
        """질문을 고치면 여기서 멈추므로 목록을 사람이 보고 함께 고치게 된다."""
        self.assertEqual(boundary.VIDEOS, set(archive.PUBLIC_TESTS))
        self.assertIn(check.VIDEO, boundary.VIDEOS)
        fixed = [gemini.DEFAULT_QUESTION, check.TEXT, check.VIDEO_QUESTION, relay.BLIND, gemini_relay.QUESTION, gemini_relay.LENGTH,
                 evidence.SPEECH, evidence.SOUND, evidence.BLIND, *gemini_relay.PUBLIC_QUESTIONS,
                 *(gemini_relay.ASKED + q for q in gemini_relay.PUBLIC_QUESTIONS)]
        self.assertEqual(boundary.QUESTIONS, {boundary.mark(text) for text in fixed})

    def test_a_pull_request_never_calls_google(self):
        out = io.StringIO()
        with mock.patch.dict(os.environ, {"GITHUB_EVENT_NAME": "pull_request", "GEMINI_API_KEY": KEY}), contextlib.redirect_stdout(out):
            self.assertEqual(check.main(["--free-tier-confirmed"]), 0)
        self.assertEqual(self.net.sent, [])
        self.assertIn("생략", out.getvalue())


class Redirect(unittest.TestCase):
    def test_a_redirect_is_not_followed(self):
        """다른 주소로 넘기면 키가 따라가므로 멈춘다. 이 컴퓨터 안의 가짜 서버로 확인한다."""
        hits = []

        class Server(BaseHTTPRequestHandler):
            def do_GET(self):
                hits.append(self.path)
                self.send_response(302 if self.path == "/first" else 200)
                self.send_header("Location", "/second")
                self.end_headers()

            def log_message(self, *_):
                pass
        server = HTTPServer(("127.0.0.1", 0), Server)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        with mock.patch.object(boundary, "outgoing"), mock.patch.dict(os.environ, {"no_proxy": "127.0.0.1", "NO_PROXY": "127.0.0.1"}), \
                self.assertRaises(SystemExit) as stopped:
            gemini._call("GET", f"http://127.0.0.1:{server.server_port}/first", KEY)
        self.assertEqual(hits, ["/first"])
        self.assertIn("302", str(stopped.exception))


class Documents(unittest.TestCase):
    def test_no_document_tells_to_send_a_users_link(self):
        for name in (".claude/skills/video/SKILL.md", ".claude/skills/watch/SKILL.md", "docs/gemini-relay.md", "docs/video.md", "docs/watch.md"):
            text = (ROOT / name).read_text(encoding="utf-8")
            with self.subTest(name):
                self.assertIn("boundary.py", text)
                for line in re.findall(r"^.*(?:relay\.py (?:send|verify)|watch\.py[^\n]*--engine gemini).*$", text, re.M):
                    urls = re.findall(r'--url "([^"]*)"', line)
                    self.assertTrue(urls and set(urls) <= boundary.VIDEOS | boundary.PAGES, line)


if __name__ == "__main__":
    unittest.main()
