import contextlib
import copy
import http.client
import http.server
import importlib.util
import io
import json
import os
import pathlib
import stat
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from unittest import mock

ROOT = pathlib.Path(__file__).parents[1]
APP = ROOT / "prototypes" / "video-knowledge-archive"
sys.path.insert(0, str(APP))
import analyze  # noqa: E402
import archive  # noqa: E402
import gemini_relay  # noqa: E402
spec = importlib.util.spec_from_file_location("video_archive_serve", APP / "serve.py")
serve = importlib.util.module_from_spec(spec)
spec.loader.exec_module(serve)

DEMO = "https://www.youtube.com/watch?v=SYNTH-demo%d"


class Case(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = pathlib.Path(folder.name) / "store" / "archive.db"
        self.store = archive.Archive(self.path)

    def fails(self, code, work, *args, **kwargs):
        with self.assertRaises(archive.Bad) as caught:
            work(*args, **kwargs)
        self.assertEqual(caught.exception.code, code)

    def analysed(self, n=1, **kwargs):
        key = self.store.add(DEMO % n)["id"]
        self.store.begin(key)
        analyze.run(self.store, analyze.Mock(), key, **kwargs)
        return key

    def analysis(self, n=1, **change):
        key = self.analysed(n)
        body = self.store.latest(key)
        self.store.delete(key)
        return {**body, **change}


class Links(Case):
    def test_every_form_of_a_link_is_one_video(self):
        code = "SYNTH-demo1"
        for url in (f"https://youtu.be/{code}?si=abc&t=30", f"http://www.youtube.com/watch?t=5&v={code}&list=PL1",
                    f"https://m.youtube.com/shorts/{code}", f"https://youtube.com/live/{code}?feature=share",
                    f" https://music.youtube.com/watch?v={code}#top ", f"https://www.youtube-nocookie.com/embed/{code}"):
            self.assertEqual(archive.identify(url), (f"yt-{code}", DEMO % 1), url)
        first = archive.identify("https://Example.com:443/v?b=2&a=1&utm_source=x#t=3")
        self.assertEqual(first, archive.identify("https://example.com/v?a=1&b=2"))
        self.assertNotEqual(first[0], archive.identify("https://example.com/v?a=1&b=3")[0])

    def test_unsafe_or_incomplete_links_are_refused(self):
        for url in ("javascript:alert(1)", "file:///etc/passwd", "https://a:b@example.com/", "https://youtu.be/short", "example.com",
                    "https://www.youtube.com/@channel", "https://example.com:x/", "https://exa mple.com/", "", None, 5):
            self.fails("url", archive.identify, url)


class Flow(Case):
    def test_link_to_registered_and_found(self):
        key = self.analysed(2)
        self.assertEqual(self.store.get(key)["state"], "pending")
        packet = self.store.packet(key)
        answer = packet["answer"]
        answer.update(decision="approved", notes="합성 검수")
        answer["claims"][0].update(check="disputed", source="https://example.org/study")
        self.store.load(answer)
        view = self.store.get(key)
        self.assertEqual((view["state"], view["analysis"]["review"]["reviewer"]), ("approved", "GPT"))
        self.assertEqual([c["check"] for c in view["analysis"]["claims"]], ["disputed", "unverified"])
        self.assertEqual([v["id"] for v in self.store.find("산책 수면", state="approved")["videos"]], [key])
        self.assertEqual(self.store.find("산책 가구")["videos"], [])
        self.assertEqual(view["analysis"]["moments"][0]["link"], DEMO % 2 + "&t=130s")

    def test_running_it_all_again_adds_nothing(self):
        first = self.analysed()
        self.assertFalse(self.store.add("https://youtu.be/SYNTH-demo1")["created"])
        self.assertEqual(self.analysed(), first)
        body = self.store.latest(first)
        self.assertFalse(self.store.load({**body, "analyzed_at": "later"})["created"])
        self.assertEqual((self.store.get(first)["versions"], self.store.find()["total"]), (1, 1))

    def test_everything_survives_a_restart(self):
        key = self.analysed()
        self.store.decide(key, "approved")
        self.store.edit(key, {"note": "다시 볼 것", "tags": ["나무"]})
        other = self.store.add(DEMO % 2)["id"]
        self.store.begin(other)
        before = self.store.get(key)
        again = archive.Archive(self.path)
        again.recover()
        self.assertEqual(again.get(key), before)
        self.assertEqual((again.get(other)["job"], again.get(other)["error"]), ("failed", "interrupted"))
        again.begin(other)

    def test_health_claims_are_never_shown_as_facts(self):
        made = self.store.get(self.analysed(2))["analysis"]
        self.assertTrue(made["health"])
        self.assertEqual({c["check"] for c in made["claims"]}, {"unverified"})
        # A category of health covers claims the model forgot to mark.
        body = self.analysis(2)
        body["parts"][0]["content"]["claims"][0]["health"] = False
        self.assertTrue(all(c["health"] for c in self.store.get(self.store.take(body)["id"])["analysis"]["claims"]))

    def test_times_outside_the_section_get_no_link(self):
        late = self.store.get(self.analysed(2))["analysis"]["moments"][-1]
        self.assertEqual((late["at"], late["link"], late["doubt"]), ("21:00", None, True))

    def test_edits_stay_after_a_new_analysis(self):
        key = self.analysed()
        self.store.edit(key, {"title": "내 제목", "category": "취미"})
        body = copy.deepcopy(self.store.latest(key))
        body["parts"][0]["content"]["title"] = "새 분석 제목"
        self.store.take(body)
        self.assertEqual((self.store.get(key)["title"], self.store.get(key)["category"]), ("내 제목", "취미"))
        self.store.edit(key, {"title": None})
        self.assertEqual(self.store.get(key)["title"], "새 분석 제목")
        self.fails("schema", self.store.edit, key, {"id": "x"})

    def test_approved_stays_until_the_new_analysis_is_approved(self):
        key = self.analysed()
        old = self.store.packet(key)["answer"]
        self.store.decide(key, "approved")
        body = copy.deepcopy(self.store.latest(key))
        body["parts"][0]["content"]["summary"] = "바뀐 요약"
        self.store.take(body)
        view = self.store.get(key)
        self.assertEqual((view["state"], view["newer"]), ("approved", "pending"))
        self.assertNotIn("바뀐", view["analysis"]["summary"][0]["text"])
        self.fails("stale", self.store.review, {**old, "decision": "approved"})
        self.store.decide(key, "approved")
        self.assertEqual(self.store.get(key)["analysis"]["summary"][0]["text"], "바뀐 요약")

    def test_analysis_without_a_link_is_held(self):
        body = self.analysis(url=None)
        key = self.store.take(body)["id"]
        self.assertEqual(self.store.get(key)["state"], "held")
        self.fails("no_url", self.store.decide, key, "approved")
        self.fails("no_url", self.store.begin, key)
        joined = self.store.attach(key, DEMO % 1)["id"]
        self.assertEqual((self.store.get(joined)["state"], self.store.find()["total"]), ("pending", 1))
        self.assertEqual(self.store.take(body), {"id": joined, "created": False})
        self.fails("has_url", self.store.attach, joined, DEMO % 2)

    def test_owner_decision_keeps_the_reviewers_checks(self):
        key = self.analysed(2)
        answer = self.store.packet(key)["answer"]
        answer["claims"][0].update(check="supported", source="https://example.org/a")
        self.store.review(answer)
        self.store.decide(key, "approved")
        self.assertEqual(self.store.get(key)["analysis"]["claims"][0]["check"], "supported")

    def test_backup_restores_and_repeats_safely(self):
        for n in (1, 2):
            self.store.decide(self.analysed(n), "approved")
        self.store.edit("yt-SYNTH-demo1", {"note": "메모"})
        self.store.take(self.analysis(3, url=None))
        self.store.add("https://example.com/later")
        saved = json.loads(json.dumps(self.store.export(), ensure_ascii=False))
        other = archive.Archive(self.path.with_name("other.db"))
        self.assertEqual(other.load(saved)["created"], 4)
        self.assertEqual(other.export()["videos"], saved["videos"])
        self.assertEqual(other.load(saved)["created"], 0)
        self.assertEqual(other.export()["videos"], saved["videos"])


class Approval(Case):
    """An analysis of neither picture nor sound may not be approved, whichever way the approval comes in."""

    def blind(self, parts=1):
        key = self.analysed()
        body = copy.deepcopy(self.store.latest(key))
        for part in body["parts"][:parts]:
            part["content"]["basis"] = {"frames": False, "audio": False}
        self.store.take(body)
        return key

    def force(self, key):
        """An approval stored before this rule existed."""
        review = {**self.store.packet(key)["answer"], "decision": "approved", "reviewer": "사용자"}
        with self.store.db() as db:
            db.execute("UPDATE analyses SET review = ? WHERE hash = ?", (json.dumps(review), review["analysis"]))

    def test_button_and_file(self):
        key = self.blind()  # One such section among others is enough.
        self.assertFalse(self.store.get(key)["analysis"]["observed"])
        self.fails("no_original", self.store.decide, key, "approved")
        self.fails("no_original", self.store.load, {**self.store.packet(key)["answer"], "decision": "approved"})
        self.assertEqual(self.store.get(key)["state"], "pending")
        self.store.decide(key, "rejected")
        self.assertEqual(self.store.get(key)["state"], "rejected")

    def test_older_approvals_and_backups(self):
        key = self.blind()
        self.force(key)
        self.assertEqual(self.store.get(key)["state"], "pending")
        saved = self.store.export()
        other = archive.Archive(self.path.with_name("other.db"))
        self.assertEqual(other.load(saved)["unapproved"], 1)
        self.assertEqual(other.get(key)["state"], "pending")
        self.assertIsNone(other.export()["videos"][0]["analyses"][-1]["review"])

    def test_approval_cannot_be_carried_in_without_a_link(self):
        key = self.analysed()
        self.store.decide(key, "approved")
        saved = self.store.export()
        saved["videos"][0]["url"] = None
        other = archive.Archive(self.path.with_name("other.db"))
        self.assertEqual(other.load(saved)["unapproved"], 1)
        [held] = other.find()["videos"]
        self.assertEqual(other.get(other.attach(held["id"], DEMO % 1)["id"])["state"], "pending")

    def test_approval_of_another_video_does_not_count(self):
        self.store.decide(self.analysed(), "approved")
        saved = self.store.export()
        saved["videos"][0]["url"] = DEMO % 9
        other = archive.Archive(self.path.with_name("other.db"))
        self.assertEqual(other.load(saved)["unapproved"], 1)

    def test_a_file_cannot_sign_as_the_owner(self):
        key = self.analysed()
        answer = {**self.store.packet(key)["answer"], "decision": "approved"}
        for name in ("사용자", " 사용자 ", "사용자 (확인함)"):
            self.fails("reviewer", self.store.load, {**answer, "reviewer": name})
        self.store.load(answer)
        self.assertFalse(self.store.get(key)["analysis"]["review"]["owner"])
        self.store.decide(key, "approved")
        self.assertTrue(self.store.get(key)["analysis"]["review"]["owner"])


class BadInput(Case):
    def test_wrong_files_change_nothing(self):
        good = self.analysis()

        def broken(change):
            body = copy.deepcopy(good)
            change(body, body["parts"][0]["content"])
            return body
        cases = {
            "version": lambda b, c: b.update(schema="video-analysis/2"),
            "missing": lambda b, c: c.pop("summary"),
            "transcript": lambda b, c: c.update(transcript="전체 자막"),
            "type": lambda b, c: c.update(tags="공방"),
            "category": lambda b, c: c.update(category="기적"),
            "time": lambda b, c: c["moments"][0].update(at="1분 20초"),
            "seconds": lambda b, c: c["moments"][0].update(at="01:75"),
            "too long": lambda b, c: c.update(summary="가" * 3001),
            "blank": lambda b, c: c.update(title="  "),
            "boolean as number": lambda b, c: b["parts"][0].update(start=False),
            "backwards": lambda b, c: b["parts"][0].update(start=1800),
            "past the end": lambda b, c: b.update(duration=1000),
            "no parts": lambda b, c: b.update(parts=[]),
        }
        for name, change in cases.items():
            with self.subTest(name), self.assertRaises(archive.Bad):
                self.store.load(broken(change))
        for body in ([], None, {}, {"schema": []}, {"schema": "x"}):
            self.fails("unknown_schema", self.store.load, body)
        self.fails("url", self.store.load, {**good, "url": "javascript:alert(1)"})
        self.assertEqual(self.store.find()["total"], 0)

    def test_errors_do_not_repeat_unknown_names(self):
        with self.assertRaises(archive.Bad) as caught:
            self.store.load({**self.analysis(), "비밀": 1})
        self.assertNotIn("비밀", caught.exception.where)

    def test_reviews_need_a_source_and_a_real_claim(self):
        answer = self.store.packet(self.analysed(2))["answer"]
        for change, code in (({"check": "supported"}, "no_source"), ({"id": "9-9"}, "schema"),
                             ({"check": "supported", "source": "javascript:x"}, "url")):
            bad = copy.deepcopy(answer)
            bad["claims"][0].update(change)
            self.fails(code, self.store.review, bad)
        self.fails("not_found", self.store.review, {**answer, "video": "yt-none"})

    def test_a_bad_backup_adds_nothing(self):
        self.store.decide(self.analysed(), "approved")
        saved = self.store.export()
        saved["videos"].append({**copy.deepcopy(saved["videos"][0]), "url": "nonsense"})
        other = archive.Archive(self.path.with_name("other.db"))
        self.fails("url", other.load, saved)
        self.assertEqual(other.find()["total"], 0)

    def test_store_is_private_and_outside_any_repository(self):
        with self.assertRaises(PermissionError):
            archive.Archive(ROOT / "mine.db")
        if os.name == "posix":
            self.assertEqual(stat.S_IMODE(self.path.stat().st_mode), 0o600)


class LongVideos(Case):
    def test_missing_stretches(self):
        part = lambda start, end: {"start": start, "end": end}  # noqa: E731
        self.assertEqual(archive.gaps(100, [part(60, 80), part(0, 50)]), [[50, 60], [80, 100]])
        self.assertEqual(archive.gaps(100, [part(0, None)]), [])
        self.assertIsNone(archive.gaps(None, [part(0, None)]))
        self.assertEqual(analyze.sections([[1800, 4500]]), [(1800, 3600), (3600, 4500)])

    def test_stops_at_a_failure_and_later_fills_only_the_rest(self):
        key = self.analysed(3)
        view = self.store.get(key)
        self.assertEqual((view["error"], view["analysis"]["missing"]), ("rate_limit", [[1800, 4500]]))
        asked, content = [], self.store.latest(key)["parts"][0]["content"]

        class Working(analyze.Mock):
            def section(self, url, start, end, spend):
                asked.append((start, end))
                return content
        self.store.begin(key)
        self.assertIsNone(analyze.run(self.store, Working(), key, fill=True))
        self.assertEqual(asked, [(1800, 3600), (3600, 4500)])
        self.assertEqual(self.store.get(key)["analysis"]["missing"], [])
        # A failed rerun does not push the complete analysis aside.
        self.store.begin(key)
        self.assertEqual(analyze.run(self.store, analyze.Mock(), key), "rate_limit")
        self.assertEqual(self.store.get(key)["analysis"]["missing"], [])

    def test_one_analysis_at_a_time(self):
        key = self.store.add(DEMO % 1)["id"]
        self.store.begin(key)
        self.fails("busy", self.store.begin, key)
        self.fails("busy", self.store.delete, key)


class Reply:
    def __init__(self, text, status="completed"):
        self.output_text, self.status = text, status


class Refusal(Exception):
    def __init__(self, status):
        super().__init__("secret-key in message")
        self.status_code = status


class GeminiRules(Case):
    def setUp(self):
        super().setUp()
        self.content = json.loads((APP / "synthetic" / "health.json").read_text(encoding="utf-8"))["parts"][0]["content"]
        self.waits = []

    def go(self, *replies, limit=20, duration=None):
        gemini, sent = analyze.Gemini(wait=self.waits.append), []

        def ask(video, text):
            sent.append((video, text))
            reply = replies[min(len(sent), len(replies)) - 1]
            if isinstance(reply, Exception):
                raise reply
            return reply
        gemini.ask, gemini.ready = ask, lambda url: None
        key = self.store.add(DEMO % 1, duration)["id"]
        self.store.begin(key)
        return analyze.run(self.store, gemini, key, limit=limit), sent

    def good(self):
        return Reply(json.dumps(self.content))

    def test_retries_are_few_and_only_for_passing_errors(self):
        self.assertEqual(self.go(Refusal(429)), ("rate_limit", mock.ANY))
        self.assertEqual(self.waits, [5, 30])
        for status, code in ((401, "key_refused"), (403, "forbidden"), (404, "not_available"), (400, "bad_request"), (418, "provider")):
            error, sent = self.go(Refusal(status))
            self.assertEqual((error, len(sent)), (code, 1))
        error, sent = self.go(Refusal(503), self.good())
        self.assertEqual((error, len(sent)), (None, 2))
        error, sent = self.go(ValueError())
        self.assertEqual((error, len(sent)), ("provider", 1))
        error, sent = self.go(type("APITimeoutError", (Exception,), {})())
        self.assertEqual((error, len(sent)), ("unreachable", 3))

    def test_daily_limit_counts_retries(self):
        error, sent = self.go(Refusal(429), limit=2)
        self.assertEqual((error, len(sent)), ("daily_limit", 2))

    def test_unusable_answers_are_not_stored(self):
        for reply, code in ((Reply("{", "completed"), "bad_answer"), (Reply("{}"), "bad_answer"), (Reply(None), "bad_answer"),
                            (Reply("{}", "incomplete"), "incomplete")):
            error, sent = self.go(reply)
            self.assertEqual((error, len(sent)), (code, 1))
        self.assertIsNone(self.store.get("yt-SYNTH-demo1")["analysis"])

    def test_long_video_is_asked_in_sections(self):
        _, sent = self.go(self.good(), duration=4000)
        self.assertEqual([v["processing"]["start_offset"] for v, _ in sent], ["0s", "1800s", "3600s"])
        self.assertIn("from 60:00 to 66:40", sent[2][1])
        view = self.store.get("yt-SYNTH-demo1")
        self.assertEqual((view["analysis"]["synthetic"], view["analysis"]["missing"]), (False, []))

    def test_nothing_is_sent_without_a_key(self):
        with mock.patch.dict(os.environ, clear=True):
            self.fails("no_key", analyze.Gemini().ready, next(iter(archive.PUBLIC_TESTS)))
            self.fails("free_tier", analyze.Gemini().ready, DEMO % 1)
        with mock.patch.dict(os.environ, {"GEMINI_API_KEY": "x"}):
            self.fails("unsupported", analyze.Gemini().ready, "https://example.com/v")
            self.fails("free_tier", analyze.Gemini().ready, DEMO % 1)
        server = serve.Server(self.path)
        self.addCleanup(server.server_close)
        self.assertIsInstance(server.provider, analyze.Mock)

    @unittest.skipUnless(importlib.util.find_spec("google") and importlib.util.find_spec("google.genai"), "google-genai가 없습니다")
    def test_official_sdk_against_a_local_stand_in(self):
        """Uses the real SDK, but the address is this computer: nothing reaches Google."""
        seen, codes, content = [], [429, 200, 403], self.content

        class Stand(http.server.BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_POST(self):
                seen.append((self.path, self.headers["x-goog-api-key"], json.loads(self.rfile.read(int(self.headers["Content-Length"])))))
                code = codes.pop(0)
                body = {"id": "i", "status": "completed", "model": "m", "created": "2026-12-25T00:00:00Z", "updated": "2026-12-25T00:00:00Z",
                        "steps": [{"type": "model_output", "content": [{"type": "text", "text": json.dumps(content)}]}]}
                out = json.dumps(body if code == 200 else {"error": {"code": code, "message": "no"}}).encode()
                self.send_response(code)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(out)))
                self.end_headers()
                self.wfile.write(out)
        stand = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Stand)
        threading.Thread(target=stand.serve_forever, daemon=True).start()
        self.addCleanup(stand.server_close)
        self.addCleanup(stand.shutdown)
        gemini = analyze.Gemini(address=f"http://127.0.0.1:{stand.server_port}", wait=self.waits.append)
        allowed = mock.patch.object(archive, "PUBLIC_TESTS", {DEMO % 1: 600})  # The made-up link only goes to this computer.
        allowed.start()
        self.addCleanup(allowed.stop)
        key = self.store.add(DEMO % 1, 600)["id"]
        with mock.patch.dict(os.environ, {"GEMINI_API_KEY": "not-a-real-key", "NO_PROXY": "127.0.0.1"}):
            self.store.begin(key)
            self.assertIsNone(analyze.run(self.store, gemini, key))
            self.store.begin(key)
            self.assertEqual(analyze.run(self.store, gemini, key), "forbidden")
        path, sent_key, body = seen[1]
        self.assertEqual((path, sent_key, body["store"]), ("/v1/interactions", "not-a-real-key", False))
        video = body["input"][0]["content"][0]
        self.assertEqual((video["type"], video["uri"]), ("video", DEMO % 1))
        self.assertEqual(video["processing"], {"type": "static", "start_offset": "0s", "end_offset": "600s"})
        rules = body["response_format"]["schema"]
        self.assertIn("title", rules["properties"])
        self.assertNotIn("maxItems", json.dumps(rules))
        self.assertEqual(self.store.get(key)["title"], content["title"])


class ArchiveServer(Case):
    def setUp(self):
        super().setUp()
        self.server = serve.Server(self.path)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)

    def call(self, method, path, body=None, **headers):
        link = http.client.HTTPConnection("127.0.0.1", self.server.server_port, timeout=10)
        self.addCleanup(link.close)
        link.request(method, path, body if isinstance(body, (bytes, type(None))) else json.dumps(body),
                     {"X-Archive": "1", **{k.replace("_", "-"): v for k, v in headers.items()}})
        reply = link.getresponse()
        text = reply.read()
        return reply, json.loads(text) if "json" in reply.getheader("Content-Type") else text

    def settle(self, key):
        for _ in range(100):
            _, view = self.call("GET", f"/api/videos/{key}")
            if view["job"] != "running":
                return view
            time.sleep(0.02)
        self.fail("analysis did not end")

    def test_one_link_is_enough(self):
        _, done = self.call("POST", "/api/videos", {"url": "https://youtu.be/SYNTH-demo1"})
        self.assertEqual(self.settle(done["id"])["state"], "pending")
        self.assertFalse(self.call("POST", "/api/videos", {"url": DEMO % 1})[1]["created"])
        reply, view = self.call("PATCH", f"/api/videos/{done['id']}", {"note": "가"})
        self.assertEqual((reply.status, view["note"]), (200, "가"))
        self.assertEqual(self.call("GET", "/api/videos?q=%EC%97%86%EC%9D%8C")[1]["videos"], [])
        self.assertEqual(len(self.call("GET", "/api/export")[1]["videos"]), 1)
        self.assertEqual(self.call("DELETE", f"/api/videos/{done['id']}")[0].status, 200)
        self.assertEqual(self.call("GET", f"/api/videos/{done['id']}")[0].status, 404)

    def test_unknown_video_waits_instead_of_getting_made_up_content(self):
        _, done = self.call("POST", "/api/videos", {"url": "https://youtu.be/AAAAAAAAAAA"})
        view = self.settle(done["id"])
        self.assertEqual((view["state"], view["error"], view["analysis"]), ("waiting", "not_connected", None))

    def test_other_sites_are_refused(self):
        self.assertEqual(self.call("GET", "/api/videos", Host="evil.example")[0].status, 403)
        self.assertEqual(self.call("POST", "/api/videos", {"url": DEMO % 1}, X_Archive="")[0].status, 403)
        self.assertEqual(self.store.find()["total"], 0)

    def test_bad_requests_get_a_code(self):
        for body, code in ((b"{", "not_json"), (b"[]", "not_json"), ({"url": 5}, "url"), ({"url": DEMO % 1, "duration": -1}, "schema")):
            reply, got = self.call("POST", "/api/videos", body)
            self.assertEqual((reply.status, got["error"]), (400, code))
        for path in ("/api/none", "/archive.py", "/../archive.py", "/api/videos/yt-x/packet"):
            self.assertEqual(self.call("GET", path)[0].status, 404, path)
        self.assertEqual(self.call("POST", "/api/videos/yt-x/decision", {"decision": "approved"})[0].status, 404)

    def test_nothing_is_cached_or_logged(self):
        out = io.StringIO()
        with contextlib.redirect_stderr(out), contextlib.redirect_stdout(out):
            reply, _ = self.call("GET", "/api/videos")
            page, _ = self.call("GET", "/")
        self.assertEqual((out.getvalue(), reply.getheader("Cache-Control")), ("", "no-store"))
        self.assertIn("frame-ancestors 'none'", page.getheader("Content-Security-Policy"))


class Keeping(ArchiveServer):
    """Registering, naming and sorting without any analysis (#148)."""

    def setUp(self):
        super().setUp()
        self.answers, self.asked = {}, []
        outer = self

        class YouTube(http.server.BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_GET(self):
                outer.asked.append(self.path)
                self.send_response(200 if outer.answers else 404)
                self.end_headers()
                self.wfile.write(json.dumps(outer.answers).encode())
        site = http.server.ThreadingHTTPServer(("127.0.0.1", 0), YouTube)
        threading.Thread(target=site.serve_forever, daemon=True).start()
        self.addCleanup(site.server_close)
        self.addCleanup(site.shutdown)
        no_proxy = mock.patch.dict(os.environ, {"no_proxy": "127.0.0.1"})
        no_proxy.start()
        self.addCleanup(no_proxy.stop)
        self.server.provider = analyze.Keep(f"http://127.0.0.1:{site.server_port}/oembed")

    def add(self, url, **more):
        """Registers and then asks YouTube, as the owner does with the button."""
        return self.call("POST", "/api/videos/" + self.call("POST", "/api/videos", {"url": url, **more})[1]["id"] + "/about", {})[1]

    test_one_link_is_enough = test_unknown_video_waits_instead_of_getting_made_up_content = None

    def test_registering_asks_nobody(self):
        """A kept link says what someone watches, so YouTube hears of it only when the owner asks (#310)."""
        self.answers = {"title": "제목"}
        key = self.call("POST", "/api/videos", {"url": "https://youtu.be/AAAAAAAAAAA"})[1]["id"]
        for path in ("/api/videos", f"/api/videos/{key}", "/api/export"):
            self.call("GET", path)
        self.server.store.load(self.store.export())
        self.assertEqual((self.asked, self.store.get(key)["named"]), ([], False))
        self.assertTrue(self.call("POST", f"/api/videos/{key}/about", {})[1]["named"])
        self.assertEqual(len(self.asked), 1)
        self.server.provider = analyze.Mock()
        self.assertEqual(self.call("POST", f"/api/videos/{key}/about", {})[0].status, 404)

    def test_title_channel_and_shape_come_from_youtube(self):
        self.answers = {"title": " 쉬운\n영어 회화 ", "author_name": "채널", "width": 113, "height": 200, "html": "<iframe>"}
        view = self.add("https://youtu.be/AAAAAAAAAAA")
        self.assertEqual([view[k] for k in ("title", "named", "channel", "category", "tall", "state", "job")],
                         ["쉬운 영어 회화", True, "채널", "영어·언어", True, "waiting", "idle"])
        self.assertEqual(len(self.asked), 1)
        self.call("POST", "/api/videos", {"url": "https://youtu.be/AAAAAAAAAAA"})
        self.add("https://example.com/video")
        self.assertEqual(len(self.asked), 1)  # Neither a known video nor another site's link is asked about.
        backup = self.store.export()
        self.store.delete(view["id"])
        self.store.load(backup)
        self.assertEqual({**self.store.get(view["id"]), "added": 0}, {**{k: v for k, v in view.items() if k not in ("categories", "provider")}, "added": 0})

    def test_kept_without_an_answer_or_with_a_strange_one(self):
        view = self.add("https://youtube.com/shorts/AAAAAAAAAAA")
        self.assertEqual((view["named"], view["category"], view["tall"], view["error"]), (False, "미분류", True, None))
        for n, strange in enumerate(([1], {"title": 5, "height": "x"}, {"title": "", "author_name": None})):
            self.answers = strange
            self.assertFalse(self.add(f"https://youtu.be/BBBBBBBBBB{n}")["named"], strange)

    def test_owner_decides_title_and_section(self):
        view = self.add("https://youtu.be/AAAAAAAAAAA", title="성경 읽기")
        self.assertEqual(view["category"], "신앙·성경")
        for given, shown in (("새벽 묵상", "새벽 묵상"), (None, "신앙·성경"), ("기술", "업무·IT")):
            self.store.edit(view["id"], {"category": given})
            self.assertEqual(self.store.get(view["id"])["category"], shown)
        self.assertEqual([v["id"] for v in self.store.find(category="업무·IT")["videos"]], [view["id"]])
        self.assertEqual(self.store.find()["categories"], ["업무·IT"])
        self.fails("schema", self.store.edit, view["id"], {"category": ""})

    def test_latin_words_stand_alone(self):
        self.assertIsNone(archive.section("Daily rain, bits and kit"))
        self.assertEqual(archive.section("AI로 정리"), "AI·자동화")


class Knowledge(Case):
    """Fields the owner controls, retries and what a reviewer explains (#108)."""

    def test_interest_can_be_set_changed_and_removed(self):
        one, two = self.analysed(1), self.analysed(2)
        self.assertEqual(self.store.find()["interests"], [])
        self.store.edit(one, {"interest": 1})
        self.store.edit(two, {"interest": 3})
        first = self.store.find()["interests"][0]
        self.assertEqual((first["score"], first["tag"] in self.store.get(two)["tags"]), (3, True))
        self.store.edit(two, {"interest": None})
        self.store.delete(one)
        self.assertEqual(self.store.find()["interests"], [])
        for wrong in (0, 4, "높음"):
            self.fails("schema", self.store.edit, two, {"interest": wrong})

    def test_failures_are_counted_until_one_works(self):
        key = self.store.add("https://youtu.be/AAAAAAAAAAA")["id"]
        for n in (1, 2):
            self.store.begin(key)
            analyze.run(self.store, analyze.Mock(), key)
            self.assertEqual((self.store.get(key)["tries"], self.store.get(key)["error"]), (n, "not_connected"))
        self.store.begin(key)
        self.store.finish(key)
        self.assertEqual(self.store.get(key)["tries"], 0)

    def test_store_from_before_these_columns_still_opens(self):
        key = self.analysed()
        with self.store.db() as db:
            db.execute("ALTER TABLE videos DROP COLUMN tries")
            db.execute("ALTER TABLE videos DROP COLUMN tried_at")
        for _ in range(2):
            view = archive.Archive(self.path).get(key)
            self.assertEqual((view["tries"], view["state"]), (0, "pending"))

    def test_backup_keeps_when_it_was_added_and_older_backups_load(self):
        key = self.analysed()
        with self.store.db() as db:
            db.execute("UPDATE videos SET added = '2026-01-02T03:04:05+00:00'")
        self.store.edit(key, {"interest": 2, "channel": "합성 채널", "language": "한국어"})
        backup = self.store.export()
        self.store.delete(key)
        self.store.restore(backup)
        view = self.store.get(key)
        self.assertEqual((view["added"], view["interest"], view["channel"]), ("2026-01-02T03:04:05+00:00", 2, "합성 채널"))
        self.store.delete(key)
        old = copy.deepcopy(backup)
        del old["videos"][0]["added"]
        self.assertEqual(self.store.restore(old)["created"], 1)
        backup["videos"][0]["added"] = "어제"
        self.fails("schema", self.store.restore, backup)

    def test_explanations_come_from_the_review_and_are_found(self):
        key = self.analysed()
        answer = {**self.store.packet(key)["answer"], "decision": "approved", "plain": "쉽게 말하면", "use": "주말에 해 본다"}
        self.store.bring(answer)
        self.store.decide(key, "approved")  # The owner's decision keeps them.
        self.assertEqual(self.store.get(key)["analysis"]["review"]["use"], "주말에 해 본다")
        self.assertEqual(len(self.store.find("주말에")["videos"]), 1)
        old = {k: v for k, v in answer.items() if k not in ("plain", "use")}
        self.assertEqual(self.store.bring(old)["id"], key)
        self.assertEqual(self.store.get(key)["analysis"]["review"]["plain"], "")


class PublicRelay(Case):
    URL = "https://www.youtube.com/watch?v=WP6g1zump_o"

    def ask(self, url=None, **change):
        real = json.loads((APP / "public-test" / "WP6g1zump_o.json").read_text(encoding="utf-8"))
        content = {**real["parts"][0]["content"], "basis": {"frames": True, "audio": True}}
        got = {"state": "answered", "text": json.dumps(content), "evidence": {"tokens_by_modality": {"text": 9, "video": 9}}, **change}
        sent = []
        provider = gemini_relay.Relay(send=lambda request, ref: sent.append(request) or got)
        key = self.store.add(url or self.URL)["id"]
        self.store.begin(key)
        return analyze.run(self.store, provider, key), sent, self.store.get(key)

    def test_sound_counts_only_with_a_record_of_it(self):
        error, sent, view = self.ask()
        self.assertEqual((error, len(sent), view["state"]), (None, 1, "pending"))
        self.assertEqual((view["analysis"]["frames"], view["analysis"]["audio"]), (True, False))
        self.assertTrue(view["analysis"]["prompt"].startswith("video-relay/1-"))

    def test_other_videos_are_never_sent(self):
        for url in (DEMO % 1, "https://youtu.be/AAAAAAAAAAA"):
            error, sent, view = self.ask(url)
            self.assertEqual((error, sent, view["analysis"]), ("not_public_test", [], None))

    def test_unproven_failed_or_broken_answers_are_not_stored(self):
        for change, code in (({"state": "unproven"}, "incomplete"), ({"state": "failed", "reason": "HTTP 429"}, "rate_limit"),
                             ({"state": "failed", "reason": "TimeoutError"}, "unreachable"), ({"text": "{"}, "bad_answer"),
                             ({"text": '{"title": "가"}'}, "bad_answer")):
            error, _, view = self.ask(**change)
            self.assertEqual((error, view["analysis"]), (code, None))

    def test_question_fits_the_relay(self):
        gemini_relay.actions.request("video", gemini_relay.QUESTION, self.URL)

    def test_only_the_agreed_videos_are_in_the_repository(self):
        files = [json.loads(p.read_text(encoding="utf-8")) for p in (APP / "public-test").iterdir() if not p.name.endswith(".review.json")]
        self.assertEqual({archive.read_analysis(f)["url"] for f in files}, set(gemini_relay.PUBLIC_TESTS))


class Files(unittest.TestCase):
    def test_browser(self):
        if subprocess.run(["node", "-e", "require('playwright')"], cwd=ROOT, capture_output=True).returncode:
            self.skipTest("Playwright가 없습니다")
        done = subprocess.run(["node", "tests/video_archive.browser.cjs"], cwd=ROOT, capture_output=True, text=True, timeout=240)
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)

    def test_behind_a_login_in_browser(self):
        """A host that asks for a login before every file: still an app of its own, and nothing without the login (#381)."""
        if subprocess.run(["node", "-e", "require('playwright')"], cwd=ROOT, capture_output=True).returncode:
            self.skipTest("Playwright가 없습니다")
        done = subprocess.run(["node", "tests/video_archive_gate.browser.cjs"], cwd=ROOT, capture_output=True, text=True, timeout=120)
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)

    def test_private_file_in_browser(self):
        """A made-up private file: local analysis, import, search, and nothing sent out or left in the browser (#297)."""
        if subprocess.run(["node", "-e", "require('playwright')"], cwd=ROOT, capture_output=True).returncode:
            self.skipTest("Playwright가 없습니다")
        if not (shutil.which("ffmpeg") and shutil.which("ffprobe")):
            self.skipTest("ffmpeg가 없습니다")
        done = subprocess.run(["node", "tests/video_archive_private.browser.cjs"], cwd=ROOT, capture_output=True, text=True, timeout=120)
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)

    def test_screen_code_treats_content_as_text(self):
        code = (APP / "web" / "app.js").read_text(encoding="utf-8")
        self.assertNotRegex(code, r"innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|localStorage|sessionStorage")

    def test_only_made_up_examples_are_published(self):
        files = list((APP / "synthetic").glob("*.json"))
        self.assertEqual(len(files), 3)
        for path in files:
            video = json.loads(path.read_text(encoding="utf-8"))
            self.assertIn("SYNTH-", video["url"])
            for part in video["parts"]:
                archive.check(part["content"], "content")
                self.assertTrue(part["content"]["title"].startswith("[가상]"))


if __name__ == "__main__":
    unittest.main()
