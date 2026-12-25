import contextlib
import copy
import http.client
import importlib.util
import json
import os
import pathlib
import subprocess
import sys
import tempfile
import threading
import time
import types
import unittest
from unittest import mock

ROOT = pathlib.Path(__file__).parents[1]
APP = ROOT / "prototypes" / "video-knowledge-archive"


def load(name):
    """By path, and under the plain name only while loading: other prototypes also have a serve.py."""
    spec = importlib.util.spec_from_file_location(name, APP / f"{name}.py")
    made = importlib.util.module_from_spec(spec)
    sys.modules[name] = made
    spec.loader.exec_module(made)
    return made


before = {n: sys.modules.get(n) for n in ("archive", "provider", "serve")}
archive, provider, serve = load("archive"), load("provider"), load("serve")
for name, module in before.items():
    sys.modules.pop(name) if module is None else sys.modules.update({name: module})

URL = "https://www.youtube.com/watch?v=SYNTHETIC0"


def made(number=1, duration=None):
    return provider.analyze(provider.Mock(), URL + str(number), duration, sleep=lambda s: None)


def decision(record, **changes):
    return {"id": record["id"], "digest": record["digest"], "decision": "approve", "reviewer": "GPT", "note": "", **changes}


def result(*items):
    return {"schema": "review-result/1", "synthetic": True, "items": list(items)}


class Base(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = pathlib.Path(folder.name) / "private" / "a.db"
        self.store = self.open()

    def open(self, **options):
        store = archive.Archive(self.path, **options)
        self.addCleanup(store.close)
        return store

    def refuses(self, code, job, *args, **options):
        with self.assertRaises(archive.Bad) as caught:
            job(*args, **options)
        self.assertEqual(caught.exception.code, code)


class Addresses(Base):
    def test_every_form_of_one_video_is_one_id(self):
        for url in (URL + "1", "https://youtu.be/SYNTHETIC01?si=abc", "http://m.youtube.com/watch?t=9s&v=SYNTHETIC01&list=x",
                    "https://www.youtube.com/shorts/SYNTHETIC01", "https://youtube.com/live/SYNTHETIC01?feature=share",
                    "https://www.youtube-nocookie.com/embed/SYNTHETIC01", " https://WWW.YouTube.com/watch?v=SYNTHETIC01#t=3 "):
            self.assertEqual(archive.canonical(url), ("yt-SYNTHETIC01", URL + "1", "youtube"))
        same = {archive.canonical(u)[0] for u in ("https://Video.example/a/?b=2&a=1&utm_source=x", "http://video.example:80/a?a=1&b=2#z")}
        self.assertEqual(len(same), 1)

    def test_bad_addresses(self):
        for url in ("", None, 3, "javascript:alert(1)", "file:///etc/passwd", "https://localhost/x", "https://a:b@video.example/",
                    "https://video.example/a b", "https://video.example:x/", "https://[bad/"):
            self.refuses("url", archive.canonical, url)
        for url in ("https://www.youtube.com/", "https://www.youtube.com/playlist?list=PL1", "https://youtu.be/short",
                    "https://www.youtube.com/watch?v=SYNTHETIC01x"):
            self.refuses("youtube_id", archive.canonical, url)


class Shape(Base):
    def test_schema_problems_name_the_place_but_not_the_content(self):
        good = made()
        broken = {
            "missing": lambda c: c.pop("summary"), "extra": lambda c: c.update(transcript="비밀"),
            "type": lambda c: c.update(video_accessible=1), "enum": lambda c: c.update(category="비밀"),
            "long": lambda c: c.update(summary="비" * 3001), "time": lambda c: c["moments"][0].update(at="1:75"),
            "newline": lambda c: c["moments"][0].update(at="01:15\nx"), "many": lambda c: c.update(tags=["a"] * 13),
        }
        for name, spoil in broken.items():
            with self.subTest(name):
                bad = copy.deepcopy(good)
                spoil(bad["segments"][0]["content"])
                with self.assertRaises(archive.Bad) as caught:
                    self.store.take(bad)
                self.assertEqual(caught.exception.code, "schema")
                self.assertNotIn("비밀", caught.exception.where)
        self.assertEqual(self.store.records(), [])

    def test_envelope(self):
        def bad(code, **changes):
            self.refuses(code, self.store.take, made() | changes)
        part = made()["segments"][0]
        bad("synthetic", synthetic=False)
        bad("segments", segments=[part | {"start": 5, "end": 5}])
        bad("segments", segments=[part, part])
        bad("segments", segments=[part | {"end": 100}, part | {"start": 50, "end": 150}])
        bad("segments", segments=[part | {"content": None}])
        bad("empty", segments=[part | {"content": None, "error": "server"}])
        bad("time", source=made()["source"] | {"analyzed_at": "2026-12-25T00:00:00"})
        bad("unknown_file", schema="video-analysis/2")
        for text in ("{", "NaN", "[" * 100000):
            self.refuses("json", archive.read_json, text)


class Flow(Base):
    def test_from_address_to_registration_and_again(self):
        record, new = self.store.add("https://youtu.be/SYNTHETIC01")
        self.assertEqual((new, record["state"]), (True, "waiting"))
        self.assertFalse(self.store.add(URL + "1&t=5")[1])
        analysis = made()
        record, changed = self.store.store(analysis)
        self.assertEqual((changed, record["state"]), (True, "review"))
        request = self.store.review_request()
        self.assertEqual([i["id"] for i in request["items"]], ["yt-SYNTHETIC01"])
        answer = result(decision(request["items"][0], edits={"title": "고친 제목"}))
        self.assertEqual(self.store.take(json.loads(json.dumps(answer)))[0]["result"], "registered")
        # Everything once more: nothing is added and nothing changes.
        self.assertEqual(self.store.take(answer)[0]["result"], "same")
        self.assertEqual(self.store.take(analysis)[0]["result"], "same")
        self.assertEqual((len(self.store.records()), self.store.history(record["id"])), (1, []))
        self.assertEqual(self.store.review_request()["items"], [])
        self.store.close()
        kept = archive.view(self.open().get("yt-SYNTHETIC01"))
        self.assertEqual((kept["state"], kept["analysis"]["title"]), ("registered", "고친 제목"))

    def test_claims_are_never_verified_by_the_model(self):
        record = self.store.store(made())[0]
        shown = archive.view(record)["analysis"]
        self.assertTrue(shown["health"])
        self.assertEqual([c["status"] for c in shown["claims"]], ["speaker", "unconfirmed"])
        one = self.store.take(result(decision(record, checks={"0": {"status": "verified", "source": None}})))
        self.assertEqual(one[0]["error"], "source_needed")
        one = self.store.take(result(decision(record, checks={"0": {"status": "verified", "source": "javascript:x"}})))
        self.assertEqual(one[0]["error"], "url")
        good = {"0": {"status": "verified", "source": "https://study.example/1"}}
        self.assertEqual(self.store.take(result(decision(record, checks=good)))[0]["result"], "registered")
        self.assertEqual(archive.view(self.store.get(record["id"]))["analysis"]["claims"][0]["status"], "verified")

    def test_without_the_original_it_stays_held(self):
        page = json.loads((APP / "synthetic" / "import-page-only.json").read_text("utf-8"))
        self.assertEqual(self.store.take(page)[0]["result"], "held")
        self.assertEqual(self.store.take(page)[0]["result"], "same")
        refused = self.store.take(result(decision(self.store.records()[0])))
        self.assertEqual(refused[0]["error"], "no_source")
        # The same goes for a known address whose page was read instead of the video.
        page["url"] = URL + "1"
        self.assertEqual(self.store.take(page)[0]["result"], "held")
        self.assertEqual(self.store.take(made())[0]["result"], "review")
        self.refuses("weaker", self.store.take, page)

    def test_review_problems_do_not_stop_the_rest(self):
        one, two = self.store.store(made())[0], self.store.store(made(2))[0]
        done = self.store.take(result(decision(one, digest="old"), decision(two, id="yt-unknown0000"), {"id": 1}, 7,
                                      decision(two, extra=1), decision(two, decision="reject", note="다시")))
        self.assertEqual([d.get("error", d["result"]) for d in done],
                         ["stale", "not_found", "review", "review", "review", "rejected"])
        self.assertEqual(self.store.get(one["id"])["state"], "review")

    def test_new_analysis_needs_a_new_review_and_keeps_the_old_one(self):
        record = self.store.store(made())[0]
        self.store.edit(record["id"], {"title": "내 제목", "tags": ["산책", " 산책 "], "note": "메모"})
        self.store.take(result(decision(record)))
        other = made()
        other["segments"][0]["content"]["summary"] = "새 요약"
        self.assertEqual(self.store.take(other)[0]["result"], "review")
        now, (old,) = archive.view(self.store.get(record["id"])), self.store.history(record["id"])
        self.assertEqual((now["analysis"]["title"][:4], now["analysis"]["tags"], now["note"], now["review"]),
                         ("[합성]", ["산책"], "메모", None))
        self.assertEqual((old["analysis"]["title"], old["state"]), ("내 제목", "registered"))
        self.assertEqual(self.store.take(result(decision(record)))[0]["error"], "stale")

    def test_backup(self):
        self.store.take(result(decision(self.store.store(made())[0])))
        self.store.add(URL + "2")
        saved = json.loads(json.dumps(self.store.export()))
        self.assertEqual({d["result"] for d in self.store.take(saved)}, {"same"})
        other = archive.Archive(self.path.with_name("b.db"))
        self.addCleanup(other.close)
        self.assertEqual({d["result"] for d in other.take(saved)}, {"restored"})
        self.assertEqual(sorted(json.dumps(r) for r in other.records()), sorted(json.dumps(r) for r in self.store.records()))
        # An edited backup cannot register what a review could not.
        third = archive.Archive(self.path.with_name("c.db"))
        self.addCleanup(third.close)
        index = next(n for n, v in enumerate(saved["videos"]) if v["analysis"])
        for spoil in ({"id": "yt-another0000"}, {"review": None}, {"digest": "x"}, {"url": "javascript:x"}, {"state": "review"}, {"extra": 1}):
            bad = copy.deepcopy(saved)
            bad["videos"][index] |= spoil
            with self.assertRaises(archive.Bad):
                third.take(bad)
        bad = copy.deepcopy(saved)
        bad["videos"][index]["analysis"]["source"]["watched"] = False
        bad["videos"][index]["digest"] = archive.digest(bad["videos"][index]["analysis"])
        self.refuses("no_source", third.take, bad)
        self.assertEqual(third.records(), [])

    def test_private_file_and_separate_modes(self):
        self.assertEqual(self.path.stat().st_mode & 0o777, 0o600)
        self.assertEqual(self.path.parent.stat().st_mode & 0o777, 0o700)
        self.refuses("wrong_db", self.open, synthetic=False)


class Asking(Base):
    def test_long_video_keeps_what_worked_and_shows_what_is_missing(self):
        self.assertEqual(provider.stretches(4200), [(0, 1800), (1800, 3600), (3600, 4200)])
        analysis = made(2, 4200)
        record = self.store.store(analysis)[0]
        shown = archive.view(record)
        self.assertEqual((shown["analysis"]["gaps"], shown["error"]), ([[1800, 3600]], "bad_answer"))
        wrong = [m for m in shown["analysis"]["moments"] if not m["time_ok"]]
        self.assertEqual([m["at"] for m in wrong], [150])

        class Fixed(provider.Mock):
            def watch(self, url, start, end):
                self.calls += 1
                return json.dumps(analysis["segments"][0]["content"]), True
        source = Fixed()
        again = provider.analyze(source, record["url"], 4200, analysis)
        self.assertEqual((source.calls, archive.gaps(again)), (1, []))
        source.model = "other"
        with self.assertRaisesRegex(provider.Failed, "model_changed"):
            provider.analyze(source, record["url"], 4200, analysis)

    def test_unknown_length_is_unknown_coverage(self):
        self.assertEqual(archive.gaps(made()), [])   # one open-ended request "to the end"
        analysis = made()
        analysis["segments"][0]["end"] = 600
        self.assertEqual(archive.gaps(analysis), [[600, None]])

    def test_limits(self):
        waits = []
        source = provider.Mock()
        with self.assertRaisesRegex(provider.Failed, "rate_limited"):
            provider.analyze(source, URL + "4", None, sleep=waits.append)
        self.assertEqual((source.calls, waits), (3, [5, 20]))
        source.calls = 0
        with self.assertRaisesRegex(provider.Failed, "rate_limited"):
            provider.analyze(source, URL + "4", 7000, sleep=waits.append)
        self.assertEqual(source.calls, 3)            # later stretches are not tried
        for number, code in ((3, "bad_answer"), (5, "no_video"), (9, "no_sample")):
            source.calls = 0
            with self.assertRaisesRegex(provider.Failed, code):
                provider.analyze(source, URL + str(number), None)
            self.assertLessEqual(source.calls, 1)
        with self.assertRaisesRegex(provider.Failed, "too_long"):
            provider.analyze(source, URL + "1", 8 * 3600 + 1)

    def test_gemini_without_a_key_never_connects(self):
        with mock.patch.dict(os.environ, {"GOOGLE_API_KEY": "x"}, clear=True):
            source = provider.Gemini()
            with mock.patch.object(source, "connect") as connect, self.assertRaisesRegex(provider.Failed, "no_key"):
                provider.analyze(source, URL + "1", None)
            connect.assert_not_called()

    def gemini(self, *answers):
        sent, answers = [], list(answers)

        def create(**request):
            sent.append(request)
            answer = answers.pop(0)
            if isinstance(answer, Exception):
                raise answer
            return answer
        client = types.SimpleNamespace(interactions=types.SimpleNamespace(create=create))
        return provider.Gemini(client=client, model="m"), sent

    @staticmethod
    def answer(modality="video", status="completed", text=None):
        used = types.SimpleNamespace(input_tokens_by_modality=[types.SimpleNamespace(modality=modality, tokens=9)])
        content = json.dumps(made()["segments"][0]["content"]) if text is None else text
        return types.SimpleNamespace(status=status, output_text=content, usage=used)

    def test_gemini_request(self):
        source, sent = self.gemini(self.answer(), self.answer())
        made = provider.analyze(source, URL + "1", 2000)
        self.assertEqual((made["source"]["provider"], made["source"]["watched"], made["synthetic"]), ("gemini", True, False))
        self.assertEqual(sent[1]["input"][0], {"type": "video", "uri": URL + "1", "resolution": "low", "processing": {
            "type": "static", "start_offset": "1800s", "end_offset": "2000s"}})
        self.assertIs(sent[0]["store"], False)
        self.assertNotIn("maxLength", json.dumps(sent[0]["response_format"]))
        with self.assertRaisesRegex(provider.Failed, "site"):
            provider.analyze(source, "https://video.example/a", None)

    def test_gemini_that_did_not_see_the_video_is_held(self):
        source, _ = self.gemini(self.answer(modality="text"))
        real = archive.Archive(self.path.with_name("real.db"), synthetic=False)
        self.addCleanup(real.close)
        self.assertEqual(real.store(provider.analyze(source, URL + "1", None))[0]["state"], "held")

    def test_gemini_failures(self):
        def problem(status, **headers):
            made = Exception("secret request")
            made.status_code, made.response = status, types.SimpleNamespace(headers=headers)
            return made

        class APITimeoutError(Exception):
            pass
        waits = []
        source, sent = self.gemini(problem(429, **{"retry-after": "30"}), problem(503), self.answer())
        provider.analyze(source, URL + "1", None, sleep=waits.append)
        self.assertEqual((len(sent), waits), (3, [30, 20]))
        for bad, code in ((problem(403), "forbidden"), (problem(401), "auth"), (problem(402), "billing"), (problem(418), "other"),
                          (problem(429, **{"retry-after": "86400"}), "rate_limited"), (APITimeoutError(), "timeout"),
                          (Exception(), "network"), (self.answer(status="incomplete"), "incomplete"),
                          (self.answer(text="```json"), "bad_answer")):
            source, sent = self.gemini(bad)
            with self.assertRaises(provider.Failed) as caught:
                provider.analyze(source, URL + "1", None)
            self.assertEqual((str(caught.exception), len(sent)), (code, 1))

    @unittest.skipUnless(importlib.util.find_spec("google") and importlib.util.find_spec("google.genai"), "google-genai is not installed")
    def test_real_sdk_against_a_local_stand_in(self):
        """The official SDK accepts our request and reads the answer; no outside service is involved."""
        import http.server
        seen, replies = [], [(429, {"error": {"code": 429, "message": "x"}}), (200, {
            "id": "i", "status": "completed", "created": "2026-12-25T00:00:00Z", "updated": "2026-12-25T00:00:00Z", "model": "m",
            "usage": {"input_tokens_by_modality": [{"modality": "video", "tokens": 9}]},
            "steps": [{"type": "model_output", "content": [{"type": "text", "text": json.dumps(made()["segments"][0]["content"])}]}]})]

        class Stand(http.server.BaseHTTPRequestHandler):
            def do_POST(self):
                seen.append((self.path, json.loads(self.rfile.read(int(self.headers["Content-Length"])))))
                status, value = replies.pop(0)
                body = json.dumps(value).encode()
                self.send_response(status)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, *args):
                pass
        stand = http.server.HTTPServer(("127.0.0.1", 0), Stand)
        threading.Thread(target=stand.serve_forever, daemon=True).start()
        self.addCleanup(stand.server_close)
        self.addCleanup(stand.shutdown)
        source, waits = provider.Gemini(key="not-a-key", model="m"), []
        source.client = source.connect(base_url=f"http://127.0.0.1:{stand.server_port}")
        analysis = provider.analyze(source, URL + "1", 600, sleep=waits.append)
        self.assertTrue(analysis["source"]["watched"])
        self.assertEqual((len(seen), waits), (2, [5]))   # the SDK added no retries of its own
        path, body = seen[1]
        self.assertTrue(path.endswith("/interactions"), path)
        self.assertEqual((body["store"], body["input"][0]["content"][0]["processing"]["end_offset"]), (False, "600s"))
        self.assertIn("video_accessible", body["response_format"]["schema"]["required"])


class Program(Base):
    def setUp(self):
        super().setUp()
        self.gate = None
        self.start(provider.Mock())

    def start(self, source):
        self.server = serve.Server(self.store, source, sleep=lambda s: None)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)

    def call(self, method, path, body=None, **headers):
        link = http.client.HTTPConnection("127.0.0.1", self.server.server_port, timeout=10)
        with contextlib.closing(link):
            sent = {"X-Archive": "1", **headers}
            link.request(method, path, body=None if body is None else json.dumps(body), headers=sent)
            reply = link.getresponse()
            text = reply.read()
        return reply, json.loads(text) if "json" in reply.headers["Content-Type"] else text

    def settle(self, key):
        for _ in range(200):
            record = self.store.get(key)
            if record["state"] not in ("waiting", "analyzing"):
                return record
            time.sleep(0.02)
        self.fail("still running")

    def test_add_analyze_search(self):
        for number in (1, 2, 4):
            self.settle(self.call("POST", "/api/videos", {"url": URL + str(number)})[1]["id"])
        again = self.call("POST", "/api/videos", {"url": "https://youtu.be/SYNTHETIC01"})
        self.assertEqual((again[0].status, again[1]["new"]), (200, False))
        for query, count in (("", 3), ("q=%EC%82%B0%EC%B1%85", 1), ("category=%EA%B5%90%EC%96%91", 1), ("tag=%ED%99%9C%EC%9E%90", 1),
                             ("state=failed", 1), ("state=review", 2), ("q=zzz", 0)):
            self.assertEqual(len(self.call("GET", f"/api/videos?{query}")[1]["videos"]), count, query)

    def test_one_analysis_at_a_time_per_video(self):
        gate, source = threading.Event(), provider.Mock()
        watch = source.watch
        source.watch = lambda *a: gate.wait(10) and watch(*a)
        self.server.provider = source
        key = self.call("POST", "/api/videos", {"url": URL + "1"})[1]["id"]
        self.assertEqual(self.call("POST", "/api/videos", {"url": URL + "1"})[1]["new"], False)
        reply, value = self.call("POST", f"/api/videos/{key}/analyze", {})
        self.assertEqual((reply.status, value["error"]), (409, "busy"))
        self.assertEqual(self.call("POST", "/api/import", made())[1]["error"], "busy")
        gate.set()
        self.assertEqual(self.settle(key)["state"], "review")
        self.assertEqual(source.calls, 1)

    def test_failed_reanalysis_keeps_the_good_one(self):
        record = self.store.store(made())[0]
        self.store.take(result(decision(record)))
        self.server.provider = provider.Mock(self.path.parent)
        self.assertEqual(self.call("POST", f"/api/videos/{record['id']}/analyze", {})[0].status, 202)
        for _ in range(200):
            now = self.store.get(record["id"])
            if now["error"]:
                break
            time.sleep(0.02)
        self.assertEqual((now["state"], now["error"], now["digest"]), ("registered", "no_sample", record["digest"]))

    def test_stopped_in_the_middle(self):
        key = self.store.add(URL + "1")[0]["id"]
        self.store.begin(key)
        self.store.close()
        self.store = self.open()
        self.assertEqual((self.store.get(key)["state"], self.store.get(key)["error"]), ("failed", "interrupted"))

    def test_other_sites_are_kept_out(self):
        self.assertEqual(self.call("GET", "/api/videos", Host="evil.example")[0].status, 403)
        for headers in ({"X-Archive": ""}, {"Host": "evil.example"}):
            self.assertEqual(self.call("POST", "/api/videos", {"url": URL + "1"}, **headers)[0].status, 403)
        self.assertEqual(self.store.records(), [])
        reply, _ = self.call("GET", "/")
        self.assertIn("script-src 'self'", reply.headers["Content-Security-Policy"])
        self.assertEqual(reply.headers["Cache-Control"], "no-store")
        for path in ("/../archive.py", "/app.js/", "/api/videos/none"):
            self.assertEqual(self.call("GET", path)[0].status, 404)

    def test_bad_requests(self):
        for path, body, code in (("/api/videos", {"url": "x"}, "url"), ("/api/videos", [], "request"),
                                 ("/api/videos", {"url": URL + "1", "duration": True}, "duration"), ("/api/import", [], "unknown_file")):
            reply, value = self.call("POST", path, body)
            self.assertEqual((reply.status, value["error"]), (400, code))
        reply, value = self.call("POST", "/api/import", None, **{"Content-Length": "99999999"})
        self.assertEqual(value["error"], "too_large")


class Package(unittest.TestCase):
    def test_real_archive_is_refused_inside_the_repository(self):
        done = subprocess.run([sys.executable, APP / "serve.py", "--real", "--db", ROOT / "x.db"], capture_output=True, text=True)
        self.assertEqual(done.returncode, 2)
        self.assertFalse((ROOT / "x.db").exists())

    def test_samples_are_marked_as_made_up(self):
        for path in (APP / "synthetic").rglob("*.json"):
            text = path.read_text("utf-8")
            self.assertTrue("합성" in text or path.name in ("SYNTHETIC03.json", "SYNTHETIC04.json", "SYNTHETIC05.json"), path)

    def test_browser(self):
        if subprocess.run(["node", "-e", "require('playwright')"], capture_output=True).returncode:
            self.skipTest("Playwright is not installed")
        done = subprocess.run(["node", "tests/video_archive.browser.cjs"], cwd=ROOT, capture_output=True, text=True, timeout=240)
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)


if __name__ == "__main__":
    unittest.main()
