"""The Vercel-only candidate against a stand-in for its Blob (#383). Made-up records, feeds and times; nothing is sent anywhere."""
import datetime
import gzip
import json
import os
import pathlib
import subprocess
import sys
import unittest

ROOT = pathlib.Path(__file__).parents[1]
sys.path.insert(0, str(ROOT / "tests"))
from video_cloud_host import APP, CRON, OWNER, Blob, cloud  # noqa: E402
import archive  # noqa: E402
import desk  # noqa: E402

FEED = (APP / "synthetic" / "channel-feed.xml").read_text(encoding="utf-8")
CHANNEL = "UCsyntheticChannel000001"
DAY = datetime.timedelta(days=1)
LINK = "https://www.youtube.com/watch?v=SYNTH-demo%d"
MINE = {"Cookie": f"x=1; {cloud.COOKIE}={OWNER}", "X-Archive": "1"}


class Case(unittest.TestCase):
    def setUp(self):
        self.time = datetime.datetime(2026, 12, 27, 1, tzinfo=datetime.timezone.utc)  # A Sunday.
        self.blob, self.feed = Blob(), FEED
        self.cloud = self.another()
        self.cloud.begin()

    def another(self):
        """Another running copy of the function, with nothing in memory."""
        return cloud.Cloud(self.blob, OWNER, CRON, lambda: self.time)

    def ask(self, method, path, body=None, headers=MINE, on=None, tick=None):
        return (on or self.cloud).answer(method, path, headers, b"" if body is None else json.dumps(body).encode(), tick)

    def add(self, n, **more):
        status, got = self.ask("POST", "/api/videos", {"url": LINK % n, "title": f"제목 {n}"}, **more)
        self.assertEqual(status, 200, got)
        return got

    def tick(self, on=None):
        return (on or self.cloud).scheduled(lambda key: self.feed.encode(), DAY, 7)

    def ids(self):
        return sorted(v["id"] for v in self.ask("GET", "/api/videos")[1]["videos"])

    def choose(self):
        """The owner's channel; the app has no screen for it, so it is noted as desk.py does."""
        def work(kept):
            with desk.opened(kept, lambda: self.time) as (kept, mine, _):
                mine.channel(CHANNEL, "합성 시험 채널")
                mine.pack(kept)
        self.cloud.change(work)

    def state(self):
        return self.blob.kept[cloud.STATE]

    def fails(self, code, work, *args):
        with self.assertRaises(archive.Bad) as caught:
            work(*args)
        self.assertEqual(caught.exception.code, code)


class Doors(Case):
    def test_without_the_owner_the_blob_is_not_even_asked(self):
        self.add(1)
        self.blob.log.clear()
        before = dict(self.blob.kept)
        for name, headers in {"nobody": {}, "another account": {"Cookie": f"{cloud.COOKIE}=someone-else-" + "x" * 30}, "empty": {"Cookie": f"{cloud.COOKIE}="},
                              "other cookie": {"Cookie": f"other={OWNER}"}, "the schedule": {"Authorization": f"Bearer {CRON}"},
                              "schedule as cookie": {"Cookie": f"{cloud.COOKIE}={CRON}"}, "owner as bearer": {"Authorization": f"Bearer {OWNER}"},
                              "claims of a proxy": {"x-vercel-protection-bypass": "y", "x-vercel-cron": "1"}, "broken": {"Cookie": "\udcff;=;;"}}.items():
            for method, path in (("GET", "/api/videos"), ("GET", "/api/export"), ("GET", "/api/videos/yt-SYNTH-demo1"), ("POST", "/api/videos"),
                                 ("POST", "/api/import"), ("PATCH", "/api/videos/yt-SYNTH-demo1"), ("DELETE", "/api/videos/yt-SYNTH-demo1")):
                self.assertEqual(self.ask(method, path, {}, {**headers, "X-Archive": "1"}), (401, {"error": "login"}), (name, method, path))
        self.assertEqual((self.blob.log, self.blob.kept), ([], before))

    def test_another_site_cannot_use_the_owners_login(self):
        self.assertEqual(self.ask("POST", "/api/videos", {"url": LINK % 1}, {"Cookie": MINE["Cookie"]})[0], 403)
        self.assertEqual(self.ids(), [])

    def test_the_schedule_and_the_owner_do_not_share_a_door(self):
        self.choose()
        for headers in ({}, MINE, {"Authorization": f"Bearer {OWNER}"}, {"Authorization": CRON}, {"Authorization": "Bearer "}):
            self.assertEqual(self.ask("GET", "/cron/tick", None, headers, tick=self.tick)[0], 401, headers)
        self.assertEqual(self.ids(), [])
        right = {"authorization": f"Bearer {CRON}"}
        self.assertEqual(self.ask("GET", "/cron/tick", None, right)[0], 401)  # Not switched on.
        status, got = self.ask("GET", "/cron/tick", None, right, tick=self.tick)
        self.assertEqual((status, got["collect"]["new"]), (200, 2))
        self.assertNotIn("SYNTH", json.dumps(got))
        private = cloud.Cloud(self.blob, OWNER, None, lambda: self.time)  # Run by the scheduler itself: no address at all.
        for bearer in (CRON, "None", ""):
            self.assertEqual(private.answer("GET", "/cron/tick", {"Authorization": f"Bearer {bearer}"}, tick=self.tick)[0], 401)

    def test_missing_or_equal_secrets_do_not_start(self):
        for owner, cron in (("", CRON), ("short", CRON), (OWNER, ""), (OWNER, OWNER)):
            with self.assertRaises(ValueError):
                cloud.Cloud(self.blob, owner, cron)


class Records(Case):
    def test_the_archives_own_rules_hold(self):
        self.assertTrue(self.add(1)["created"])
        self.assertFalse(self.add(1)["created"])
        self.assertEqual(self.ask("GET", "/api/videos/yt-SYNTH-demo1", on=self.another())[1]["title"], "제목 1")
        self.assertEqual(self.ask("POST", "/api/videos", {"url": "javascript:1"}), (400, {"error": "url", "where": ""}))
        self.assertEqual(self.ask("POST", "/api/videos/yt-SYNTH-demo1/analyze", {})[1]["error"], "not_analysing")  # Asks nobody.
        self.assertEqual(self.ask("POST", "/api/videos/yt-SYNTH-demo1/about", {})[1]["error"], "not_found")
        made = {"schema": "video-archive/1", "exported_at": "2026-12-27T00:00:00+00:00", "videos": [{"url": LINK % 2, "duration": None, "edit": {}, "analyses": [{}]}]}
        before = self.state()
        self.assertEqual(self.ask("POST", "/api/import", made)[1]["error"], "schema")
        self.assertEqual(self.ask("POST", "/api/import", {"schema": "video-review/1"})[1]["error"], "schema")
        self.assertIs(self.state(), before)

    def test_only_a_change_is_written(self):
        self.add(1)
        puts = len(self.blob.puts())
        for method, path, body in (("GET", "/api/videos", None), ("GET", "/api/export", None), ("POST", "/api/videos", {"url": LINK % 1}), ("GET", "/api/nothing", None)):
            self.ask(method, path, body)
        self.assertEqual(len(self.blob.puts()), puts)

    def test_two_at_once_lose_nothing(self):
        self.blob.before = lambda: self.add(2, on=self.another())
        self.add(1)
        self.assertEqual(self.ids(), ["yt-SYNTH-demo1", "yt-SYNTH-demo2"])

    def test_always_overtaken_gives_up_and_changes_nothing(self):
        n = iter(range(2, 10))

        def faster():
            self.add(next(n), on=self.another())
            self.blob.before = faster
        self.blob.before = faster
        status, got = self.ask("POST", "/api/videos", {"url": LINK % 1})
        self.assertEqual((status, got["error"]), (409, "busy"))
        self.blob.before = None
        self.assertNotIn("yt-SYNTH-demo1", self.ids())

    def test_an_answer_that_was_lost_can_be_asked_again(self):
        self.blob.lose = True
        self.assertEqual(self.ask("POST", "/api/videos", {"url": LINK % 1})[1]["error"], "offline")
        self.assertFalse(self.add(1)["created"])
        self.assertEqual(self.ids(), ["yt-SYNTH-demo1"])


class Rounds(Case):
    def setUp(self):
        super().setUp()
        self.choose()

    def test_twice_late_and_after_a_restart(self):
        first = self.tick()
        self.assertEqual(first["collect"]["new"], 2)
        before = self.state()
        self.assertEqual(self.tick(self.another())["collect"]["channels"], 0)  # Delivered twice.
        self.assertIs(self.state(), before)
        self.time += 9 * DAY  # Every run in between was skipped.
        self.feed = FEED.replace("synthetic01", "synthetic11").replace("2026-12-26T00", f"{self.time:%Y-%m-%d}T00")
        got = self.tick(self.another())
        self.assertEqual((got["collect"]["new"], got["brief"], len(self.ids())), (1, "made", 3))

    def test_two_rounds_at_once_are_one(self):
        self.blob.before = lambda: self.tick(self.another())
        got = self.tick()
        self.assertEqual((got["collect"]["channels"], len(self.ids())), (0, 2))

    def test_the_owner_writes_during_a_round(self):
        def write():
            self.add(1, on=self.another())
        self.blob.before = write
        self.assertEqual(self.tick()["collect"]["new"], 2)
        self.assertEqual(len(self.ids()), 3)

    def test_a_failed_feed_is_tried_again(self):
        self.feed = FEED[:-20]
        self.assertEqual(self.tick()["collect"]["failed"], 1)
        self.feed = FEED
        self.time += datetime.timedelta(hours=2)
        self.assertEqual(self.tick()["collect"]["new"], 2)

    def test_what_the_owner_deleted_stays_away(self):
        self.tick()
        self.assertEqual(self.ask("DELETE", "/api/videos/yt-synthetic01")[0], 200)
        self.time += DAY
        self.tick()
        self.assertEqual(self.ids(), ["yt-synthetic02"])


class Keeping(Case):
    def test_failures_leave_the_old_state(self):
        self.add(1)
        before = self.state()
        for error, code in ((TimeoutError(), "offline"), (cloud.Blocked(), "limit")):
            self.blob.fail = error
            for method, path in (("GET", "/api/videos"), ("POST", "/api/videos")):
                self.assertEqual(self.ask(method, path, {"url": LINK % 2}), (503, {"error": code, "where": ""}))
            self.fails(code, self.tick)
            self.blob.fail = None
        self.assertIs(self.state(), before)

    def test_a_store_that_is_gone_or_broken_is_never_taken_for_empty(self):
        self.add(1)
        good = self.state()
        bomb = gzip.compress(b" " * (cloud.UNPACKED + 9))
        for raw in (b"", good[0][:-9], b"{}", gzip.compress(b"[]"), gzip.compress(b"{}"), bomb,
                    gzip.compress(json.dumps({**cloud.unpack(good[0]), "files": {"../desk-x.json": "{}"}}).encode())):
            self.blob.kept[cloud.STATE] = raw, "x"
            self.assertEqual(self.ask("POST", "/api/videos", {"url": LINK % 2})[1]["error"], "damaged")
            self.fails("damaged", self.tick)
            self.assertEqual(self.state(), (raw, "x"))
        del self.blob.kept[cloud.STATE]
        self.assertEqual(self.ask("POST", "/api/videos", {"url": LINK % 2})[1]["error"], "no_store")
        self.assertNotIn(cloud.STATE, self.blob.kept)
        self.blob.kept[cloud.STATE] = good
        self.fails("busy", self.cloud.begin)
        self.assertIs(self.state(), good)

    def test_export_brings_everything_back_elsewhere(self):
        for n in (1, 2):
            self.add(n)
        self.ask("PATCH", "/api/videos/yt-SYNTH-demo1", {"interest": 3})
        out = self.ask("GET", "/api/export")[1]
        self.blob = Blob()
        self.cloud = self.another()
        self.cloud.begin()
        self.assertEqual(self.ask("POST", "/api/import", out)[0], 200)
        self.assertEqual(self.ask("GET", "/api/export")[1]["videos"], out["videos"])

    def test_the_copy_of_a_day_comes_back_and_can_be_undone(self):
        self.choose()
        self.add(1)
        self.tick()  # Sunday: the copy is the state before this round.
        after = self.state()[0]
        self.cloud.restore("sun")
        self.assertEqual(self.ids(), ["yt-SYNTH-demo1"])
        self.assertEqual(self.blob.kept["backup-before"][0], after)
        self.cloud.restore("before")
        self.assertEqual(len(self.ids()), 3)
        for broken in ((b"broken", "x"), None):
            if broken:
                self.blob.kept[cloud.STATE] = broken
            else:
                del self.blob.kept[cloud.STATE]
            self.cloud.restore("sun")
            self.assertEqual(self.ids(), ["yt-SYNTH-demo1"])
        good = self.state()
        self.blob.kept["backup-mon"] = b"broken", "x"
        self.fails("damaged", self.cloud.restore, "mon")
        self.fails("no_store", self.cloud.restore, "tue")
        self.assertIs(self.state(), good)

    def test_no_copy_no_round(self):
        self.choose()
        before, real = self.state(), self.blob.put

        def put(name, raw, etag):
            if name.startswith("backup"):
                raise TimeoutError
            return real(name, raw, etag)
        self.blob.put = put
        self.fails("offline", self.tick)
        self.assertIs(self.state(), before)


class Limits(Case):
    def count(self, writes, month="2026-12"):
        raw, etag = self.state()
        body = cloud.unpack(raw)
        body["used"] = {"month": month, "writes": writes, "reads": 0}
        self.blob.kept[cloud.STATE] = gzip.compress(json.dumps(body).encode()), etag

    def used(self):
        return cloud.unpack(self.state()[0])["used"]

    def test_the_count_is_what_was_really_sent(self):
        self.choose()
        self.blob.before = lambda: self.add(1, on=self.another())
        self.add(2)
        self.tick()
        self.blob.before = lambda: self.add(3, on=self.another())
        self.time += DAY
        self.tick()
        self.assertEqual(self.used()["writes"], len(self.blob.puts()))

    def test_writing_stops_before_the_host_closes_and_reading_goes_on(self):
        self.choose()
        self.add(1)
        self.count(cloud.WRITES - 1)
        self.fails("limit", self.tick)  # Needs two.
        self.add(2)
        before, puts = self.state(), len(self.blob.puts())
        self.assertEqual(self.ask("POST", "/api/videos", {"url": LINK % 3}), (503, {"error": "limit", "where": "writes"}))
        self.assertEqual((len(self.blob.puts()), len(self.ids())), (puts, 2))
        self.assertIs(self.state(), before)
        self.time += 5 * DAY  # January.
        self.add(3)
        self.assertEqual((self.used()["month"], self.used()["writes"]), ("2027-01", 1))

    def test_a_full_store_takes_nothing_more_but_lets_go(self):
        for n in (1, 2):
            self.add(n)
        size, before = cloud.SIZE, self.state()
        self.addCleanup(setattr, cloud, "SIZE", size)
        cloud.SIZE = 10
        self.assertEqual(self.ask("POST", "/api/videos", {"url": LINK % 3}), (503, {"error": "limit", "where": "size"}))
        self.assertIs(self.state(), before)
        self.assertEqual(self.ask("DELETE", "/api/videos/yt-SYNTH-demo1")[0], 200)

    def test_no_bigger_than_a_function_may_take_or_answer(self):
        self.assertEqual(self.cloud.answer("POST", "/api/videos", MINE, b" " * (cloud.BODY + 1))[0], 413)
        self.add(1)
        body = cloud.BODY
        self.addCleanup(setattr, cloud, "BODY", body)
        cloud.BODY = 50
        self.assertEqual(self.ask("GET", "/api/export"), (413, {"error": "too_large", "where": "answer"}))


class Browser(unittest.TestCase):
    def test_the_same_screen_behind_a_login_with_the_blob_as_its_store(self):
        """The test of #381 with this server in place of serve.py: installable, and nothing without the login."""
        if subprocess.run(["node", "-e", "require('playwright')"], cwd=ROOT, capture_output=True).returncode:
            self.skipTest("Playwright가 없습니다")
        done = subprocess.run(["node", "tests/video_archive_gate.browser.cjs"], cwd=ROOT, capture_output=True, text=True, timeout=120,
                              env={**os.environ, "GATE_APP": "tests/video_cloud_host.py", "GATE_COOKIE": f"{cloud.COOKIE}={OWNER}"})
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)


if __name__ == "__main__":
    unittest.main()
