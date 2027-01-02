"""The list of a large archive in parts (#387): complete, in order and small. Made-up records only; nothing is sent anywhere."""
import base64
import json
import os
import pathlib
import random
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.parse

ROOT = pathlib.Path(__file__).parents[1]
sys.path.insert(0, str(ROOT / "tests"))
from video_cloud_host import OWNER, Blob, cloud, fill, many  # noqa: E402
import archive  # noqa: E402

MINE = {"Cookie": f"{cloud.COOKIE}={OWNER}", "X-Archive": "1"}


def coded(value):
    return base64.urlsafe_b64encode(json.dumps(value).encode()).decode().rstrip("=")


class Paging(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = pathlib.Path(folder.name)
        self.store = archive.Archive(self.folder / "a.db")
        self.store.restore(many(60, minute=7))

    def ids(self, **asked):
        return [v["id"] for v in self.store.find(**asked)["videos"]]

    def walk(self, limit="10", between=lambda n: None, **asked):
        got, cursor, n = [], "", 0
        while cursor is not None:
            page = self.store.page(**asked, limit=limit, cursor=cursor)
            self.assertLessEqual(len(page["videos"]), int(limit))
            got += [v["id"] for v in page["videos"]]
            cursor, n = page["next"], n + 1
            self.assertLessEqual(n, 100, "the pages do not come to an end")
            between(n)
        return got

    def restarted(self):
        """Packed and opened elsewhere, as every request in the cloud does: the rows are counted anew."""
        other = archive.Archive(self.folder / f"b{time.monotonic_ns()}.db")
        other.restore(self.store.export())
        self.store = other

    def test_the_pages_together_are_the_whole_list(self):
        for asked in ({}, {"tag": "묶음3"}, {"words": "영상 00"}, {"category": self.store.find()["categories"][0]}, {"state": "pending"}, {"words": "없는말"}):
            for limit in ("1", "7", "10", "60", "100"):
                self.assertEqual(self.walk(limit, **asked), self.ids(**asked), (asked, limit))

    def test_counts_names_and_empty_answers(self):
        first = self.store.page(limit="10")
        second = self.store.page(limit="10", cursor=first["next"])
        self.assertEqual([(p["total"], p["matched"], p["before"]) for p in (first, second)], [(60, 60, 0), (60, 60, 10)])
        whole = self.store.find()
        self.assertEqual((first["categories"], first["tags"]), (whole["categories"], whole["tags"]))
        none = self.store.page(words="없는말", limit="10")
        self.assertEqual((none["videos"], none["matched"], none["next"]), ([], 0, None))
        empty = archive.Archive(self.folder / "empty.db")
        self.assertEqual((empty.page(limit="10")["next"], empty.page(limit="10", cursor=first["next"])["videos"], empty.home()["videos"]), (None, [], []))

    def test_adding_deleting_and_restarting_between_pages(self):
        before = self.ids()

        def meddle(n):
            self.store.add(f"https://youtu.be/NEW{n:08d}")  # Newer than all: on top, not in a later page.
            self.store.delete(before[n * 10 - 1])  # The last one shown, by which the place is known.
            if n < 5:
                self.store.delete(before[n * 10 + 3])  # One not shown yet.
            self.restarted()
        gone = {before[n * 10 + 3] for n in range(1, 5)}
        self.assertEqual(self.walk(between=meddle), [k for k in before if k not in gone])

    def test_a_whole_page_deleted_moves_nothing(self):
        before = self.ids()
        for limit in (3, 10, 20):
            page = self.store.page(limit=str(limit))
            for v in page["videos"]:
                self.store.delete(v["id"])
            self.restarted()
            self.assertEqual([v["id"] for v in self.store.page(limit="100", cursor=page["next"])["videos"]], self.ids())
        self.assertEqual(self.ids(), before[33:])

    def test_the_place_survives_a_change_of_the_video_or_the_filter(self):
        page = self.store.page(tag="묶음3", limit="1")
        self.store.edit(page["videos"][0]["id"], {"tags": ["다른 것"]})
        self.assertEqual([v["id"] for v in self.store.page(tag="묶음3", limit="1", cursor=page["next"])["videos"]], self.ids(tag="묶음3")[:1])
        # Deleted and kept again, it is the newest. The place must not move there with it.
        page = self.store.page(limit="5")  # Its last one is the only one shown from its second.
        last, rest = page["videos"][-1]["id"], self.ids()[5:]
        self.store.delete(last)
        self.store.add(f"https://youtu.be/{last[3:]}")
        self.assertEqual([v["id"] for v in self.store.page(limit="100", cursor=page["next"])["videos"]], rest)

    def test_a_made_up_cursor_or_limit_is_refused(self):
        at, key = "2026-01-01T00:00:00+00:00", "yt-SYNTH000001"
        bad = ["!", "가", "A" * 1201, "AAAA", "A", coded("x"), coded({}), coded([]), coded([at]), coded([at, 1]), coded([at, [key]]), coded([2, at, "' OR 1=1 --"]),
               coded([2, at]), coded([2, at, 1]), coded([2, at, [key]]), coded([2, at, key, key]), coded([2, "9999", key]), coded([2, None, key]), coded([2, at + "\n", key]),
               coded([2, at, key + "\n"]), coded([2, at, "a" * 81]), coded([1, at, key]), coded([3, at, key]), coded(["2", at, key]), coded([True, at, key]), "W1tb" * 300]
        bad += [coded([at, *[key] * n]) for n in range(1, 7)]  # As made before #389: it does not say what was shown in today's order.
        for cursor in bad:
            with self.assertRaises(archive.Bad, msg=cursor[:40]) as caught:
                self.store.page(limit="10", cursor=cursor)
            self.assertEqual((caught.exception.code, caught.exception.where), ("page", "cursor"))
        for limit in ("", "0", "-1", "101", "1000", "1e2", "١", " 5", "5\n"):
            with self.assertRaises(archive.Bad, msg=limit):
                self.store.page(limit=limit)
        # Well formed but unknown: a place in time, nothing more.
        self.assertEqual(self.store.page(limit="100", cursor=coded([2, at, "yt-nowhere"]))["matched"], 60)

    def test_the_first_screen_has_what_the_whole_list_would_show(self):
        self.store.edit(self.ids()[50], {"category": "내 분류", "interest": 2})
        whole, home = self.store.find()["videos"], self.store.home()
        ids = lambda views: [v["id"] for v in views][:archive.SHELF]
        self.assertEqual(ids(home["videos"]), ids(whole))
        liked = lambda views: ids(sorted((v for v in views if v["interest"]), key=lambda v: -v["interest"]))
        self.assertEqual(liked(home["videos"]), liked(whole))
        for name in {v["category"] for v in whole}:
            self.assertIn(name, home["shelves"])
            self.assertEqual(ids(v for v in home["videos"] if v["category"] == name), ids(v for v in whole if v["category"] == name))
        self.assertEqual((home["check"], home["total"], home["interests"]), (60, 60, self.store.find()["interests"]))

    def test_the_largest_texts_still_fit(self):
        """Every text as long as the rules allow, in letters that take the most room, and a section and tags of its own for each video."""
        wide = "\x01"
        with self.store.db():
            for n, key in enumerate(self.ids()):
                self.store.edit(key, {"title": wide * 200, "channel": wide * 200, "category": f"{n}" + wide * 18, "note": wide * 5000,
                                      "tags": [f"{n}-{i}" + wide * 30 for i in range(20)], "interest": 3})
        size = lambda answer: len(json.dumps(answer, ensure_ascii=False).encode())
        page, home = self.store.page(limit="100", tag="55-5" + wide * 30), self.store.home()
        self.assertEqual(len(page["tags"]), archive.NAMES + 1)
        self.assertIn("55-5" + wide * 30, page["tags"])
        self.assertEqual((len(home["shelves"]), home["more"]), (archive.SECTIONS_SHOWN, 30))
        most = max(size(v) for v in page["videos"])
        self.assertLess(most * archive.PAGE + size(page["tags"]) + archive.NAMES * 130, cloud.BODY)
        self.assertLess(most * archive.SHELF * (archive.SECTIONS_SHOWN + 3), cloud.BODY)

    def test_a_file_that_fails_halfway_leaves_nothing(self):
        """A file is taken in as one change, which is also what makes opening a large store fast."""
        before, real, n = self.store.export()["videos"], self.store.learn, iter(range(10))

        def learn(*args):
            if next(n) == 5:
                raise OSError
            real(*args)
        self.store.learn = learn
        more = many(70)
        with self.assertRaises(OSError):
            self.store.restore(more)
        self.store.learn = real
        self.assertEqual(self.store.export()["videos"], before)
        self.assertEqual(self.store.restore(more)["created"], 10)


class SameSecond(unittest.TestCase):
    """Videos kept in the same second, as a pasted list is (#389). What was there at the first page is shown once, whatever is deleted."""
    AT = "2026-01-01T00:00:00+00:00"
    restarted, ids, walk = Paging.restarted, Paging.ids, Paging.walk

    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = pathlib.Path(folder.name)
        self.body = many(20, minute=20)
        random.Random(389).shuffle(self.body["videos"])  # Kept in an order that is not that of their names.
        self.fresh()

    def fresh(self):
        self.store = archive.Archive(self.folder / f"s{time.monotonic_ns()}.db")
        self.store.restore(self.body)

    def put(self, name):
        """One more in that same second."""
        key = self.store.add(f"https://youtu.be/{name}")["id"]
        with self.store.db() as db:
            db.execute("UPDATE videos SET added = ? WHERE id = ?", (self.AT, key))
        return key

    def test_the_last_five_shown_are_deleted(self):
        for asked in ({}, {"tag": "합성"}, {"words": "영상 00"}):
            for restart in (False, True):
                with self.subTest(asked=asked, restart=restart):
                    self.fresh()
                    before = self.ids(**asked)
                    page = self.store.page(**asked, limit="10")
                    self.assertEqual([v["id"] for v in page["videos"]], before[:10])
                    for key in before[5:10]:
                        self.store.delete(key)
                    if restart:
                        self.restarted()
                    after = self.store.page(**asked, limit="10", cursor=page["next"])
                    self.assertEqual([v["id"] for v in after["videos"]], before[10:])
                    self.assertEqual((after["before"], after["matched"], after["next"]), (5, 15, None))

    def test_the_order_is_by_time_then_name_and_survives_a_restart(self):
        self.put("zzzzzzzzzzz"), self.put("-----------"), self.put("ZZZZZZZZZZZ")
        before = self.ids()
        self.assertEqual(before, sorted(before, reverse=True))
        self.restarted()
        self.assertEqual(self.ids(), before)
        self.assertEqual(self.walk("7"), before)

    def test_kept_again_in_the_same_second_it_has_its_old_place(self):
        before = self.ids()
        page = self.store.page(limit="10")
        for key in (before[9], before[12]):
            self.store.delete(key)
            self.put(key[3:])
        self.assertEqual([v["id"] for v in self.store.page(limit="10", cursor=page["next"])["videos"]], before[10:])

    def test_a_new_one_in_that_second_shows_only_below_the_place(self):
        before = self.ids()
        page = self.store.page(limit="10")
        above, below = self.put("zzzzzzzzzzz"), self.put("-----------")
        self.assertEqual([v["id"] for v in self.store.page(limit="100", cursor=page["next"])["videos"]], [*before[10:], below])
        self.assertEqual(self.ids()[0], above)  # Seen by opening the list again.

    def test_any_deletions_and_additions_between_pages(self):
        for seed in range(60):
            chance = random.Random(seed)
            self.fresh()
            before, gone, new = self.ids(), set(), 0
            limit = chance.randint(1, 8)

            def meddle(n):
                nonlocal new
                there = self.ids()
                last = pages[-1][-chance.randint(1, 8):] if chance.random() < .5 else []  # Those by which the place was known.
                for key in {*last, *chance.sample(there, min(len(there), chance.randint(0, 3)))} & {*there}:
                    self.store.delete(key)
                    gone.add(key)
                if new < 5:
                    new += 1
                    self.put(f"{chance.choice('-Sz')}NEW{new:07d}")
                if not n % 3:
                    self.restarted()
            pages, cursor, n = [], "", 0
            while cursor is not None:
                page = self.store.page(limit=str(limit), cursor=cursor)
                pages.append([v["id"] for v in page["videos"]])
                cursor, n = page["next"], n + 1
                meddle(n)
            got = [k for page in pages for k in page]
            self.assertEqual(len(got), len(set(got)), seed)
            self.assertLessEqual({*before} - {*got}, gone, seed)  # Only what was deleted before its page came is missing.
            self.assertEqual([k for k in got if k in before], [k for k in before if k in got], seed)

    def test_through_the_whole_app(self):
        """Requests as the screen sends them. The state is packed and opened again for each."""
        app = cloud.Cloud(Blob(), OWNER)
        app.begin()
        fill(app, self.body)

        def ask(method, path):
            status, got = app.answer(method, f"/api/{path}", MINE)
            self.assertEqual(status, 200, got)
            return got
        before = [v["id"] for v in ask("GET", "videos")["videos"]]
        page = ask("GET", "videos?limit=10")
        for key in before[5:10]:
            ask("DELETE", f"videos/{key}")
        after = ask("GET", f"videos?limit=10&cursor={page['next']}")
        self.assertEqual([v["id"] for v in after["videos"]], before[10:])


class Large(unittest.TestCase):
    """2,000 long analyses behind the stand-in for Vercel, whose answers may have 4 MB."""
    @classmethod
    def setUpClass(cls):
        cls.size = cloud.SIZE
        cloud.SIZE = 10 ** 8  # Such texts would not fit in the 1 MB that the Blob may have (next test). Here only answers are looked at.
        cls.addClassCleanup(setattr, cloud, "SIZE", cls.size)
        cls.blob = Blob()
        cls.cloud = cloud.Cloud(cls.blob, OWNER)
        cls.cloud.begin()
        cls.body = many(2000, 4)
        fill(cls.cloud, cls.body)

    def ask(self, path, **asked):
        self.blob.log.clear()
        status, got = self.cloud.answer("GET", f"/api/{path}?{urllib.parse.urlencode(asked)}", MINE)
        self.assertEqual(self.blob.log, [("get", cloud.STATE)])  # One read for each request and nothing written.
        return status, got, len(json.dumps(got, ensure_ascii=False).encode())

    def test_list_search_and_first_screen_open(self):
        self.assertEqual(self.ask("videos")[:2], (413, {"error": "too_large", "where": "answer"}))  # Asked for everything, as before.
        self.assertEqual(self.ask("export")[0], 413)  # Known and told to the owner; nothing cut off is handed out.
        whole = [f"yt-{v['url'][-11:]}" for v in sorted(reversed(self.body["videos"]), key=lambda v: v["added"], reverse=True)]
        got, cursor = [], ""
        for _ in range(3):
            status, page, size = self.ask("videos", limit=100, cursor=cursor)
            self.assertEqual((status, page["total"], page["before"]), (200, 2000, len(got)))
            self.assertLess(size, 200_000)
            got += [v["id"] for v in page["videos"]]
            cursor = page["next"]

        def rest(kept):
            """All the other pages, on the store opened once and its records read once: every request would take seconds here."""
            with cloud.desk.opened(kept, self.cloud.now) as (_, mine, _):
                views, place = mine.store.views(), cursor
            mine.store.views = lambda: views
            while place is not None:
                page = mine.store.page(limit="100", cursor=place)
                got.extend(v["id"] for v in page["videos"])
                place = page["next"]
        self.cloud.change(rest)
        self.assertEqual(got, whole)
        status, found, _ = self.ask("videos", limit=50, q="영상 1234")
        self.assertEqual((status, [v["title"] for v in found["videos"]], found["matched"]), (200, ["[가상] 영상 1234"], 1))
        status, home, size = self.ask("videos", view="home")
        self.assertEqual((status, home["total"], home["check"]), (200, 2000, 2000))
        self.assertLess(size, 200_000)
        status, one, _ = self.ask("videos/yt-SYNTH001234")
        self.assertEqual((status, max(len(t["points"]) for t in one["analysis"]["topics"])), (200, 4))  # All of it, one video at a time.
        self.assertEqual(self.ask("videos", limit=50, cursor="x!")[:2], (400, {"error": "page", "where": "cursor"}))

    def test_the_blob_is_full_long_before(self):
        """What paging does not change: the limit of 1 MB, packed. It is met with an error, and the old state stays."""
        cloud.SIZE = self.size
        self.addCleanup(setattr, cloud, "SIZE", 10 ** 8)
        app = cloud.Cloud(Blob(), OWNER)
        app.begin()
        before = app.blob.kept[cloud.STATE]
        with self.assertRaises(archive.Bad) as caught:
            fill(app, self.body)
        self.assertEqual((caught.exception.code, caught.exception.where), ("limit", "size"))
        self.assertIs(app.blob.kept[cloud.STATE], before)


class Browser(unittest.TestCase):
    def test_turning_pages(self):
        if subprocess.run(["node", "-e", "require('playwright')"], cwd=ROOT, capture_output=True).returncode:
            self.skipTest("Playwright가 없습니다")
        done = subprocess.run(["node", "tests/video_paging.browser.cjs"], cwd=ROOT, capture_output=True, text=True, timeout=200,
                              env={**os.environ, "VIDEOS": "2000", "GATE_COOKIE": f"{cloud.COOKIE}={OWNER}"})
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)


if __name__ == "__main__":
    unittest.main()
