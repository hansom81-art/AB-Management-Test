"""The making desk (#255): requests are made in the cloud once, or the owner hears why not."""
import datetime
import hashlib
import json
import pathlib
import sys
import tempfile
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "prototypes" / "media-studio"))
import media_desk as desk  # noqa: E402
import studio  # noqa: E402

NOW = datetime.datetime(2026, 12, 27, 15, 0, tzinfo=datetime.timezone.utc)


def wish(prompt="a red boat on a calm lake", kind="이미지", at="2026-12-27T23:30:00+09:00", more=""):
    return f"제작 요청\n종류: {kind}\n크기: 가로\n설명: 잔잔한 호수\n영어 설명: {prompt}\n요청 시각: {at}\n{more}"


class DeskTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.home, self.now, self.fail, self.made = pathlib.Path(folder.name), NOW, 0, []

    def engine(self, job):
        self.made.append(job["prompt"])
        if self.fail:
            self.fail -= 1
            raise studio.Refused("엔진이 오류로 멈췄습니다.")
        name = "result.png" if job["kind"] == "image" else "result.mp4"
        (self.home / "studio" / "jobs" / job["id"] / name).write_bytes(job["id"].encode())
        return name

    def desk(self, name="one"):
        return desk.Desk(self.home / name, studio.Studio(self.home / "studio", run=self.engine), lambda: self.now)

    def test_request_becomes_a_file_with_its_hash_and_a_notice_without_content(self):
        one = self.desk()
        self.assertEqual(one.take(wish(), "f1")["result"], "waiting")
        one.run()
        out = one.pack()
        path = pathlib.Path(out["results"][0]["file"])
        self.assertEqual(hashlib.sha256(path.read_bytes()).hexdigest(), out["results"][0]["sha256"])
        self.assertEqual(out["notice"], "제작 접수대: 완성 1건.")
        self.assertEqual(one.pack()["results"], [])

    def test_nothing_is_made_twice_even_by_a_later_session(self):
        one = self.desk()
        one.take(wish(), "f1")
        one.run()
        ledger = json.loads(pathlib.Path(one.pack()["ledger"]["file"]).read_text(encoding="utf-8"))
        two = self.desk("two")
        two.load(ledger, "ledger")
        self.assertEqual(two.take(wish(), "f1")["result"], "already_read")
        self.assertEqual(two.take(wish(), "f2")["result"], "duplicate")
        two.run()
        self.assertEqual(len(self.made), 1)
        self.assertEqual(two.take(wish(more="다시: 예\n"), "f3")["result"], "waiting")
        two.run()
        self.assertEqual(len(self.made), 2)

    def test_a_session_that_died_leaves_the_request_for_the_next_one(self):
        self.desk().take(wish(), "f1")  # no ledger was uploaded, and the container is gone
        two = self.desk("two")
        self.assertEqual(two.take(wish(), "f1")["result"], "waiting")
        self.assertEqual(two.run(), {"done": 1})

    def test_one_failure_is_tried_again_and_two_are_reported(self):
        one = self.desk()
        one.take(wish(), "f1")
        self.fail = 1
        self.assertEqual(one.run(), {"done": 1})
        one.take(wish("a green hill"), "f2")
        self.fail = 5
        one.run()
        self.assertEqual(self.made.count("a green hill"), desk.TRIES)
        self.assertEqual(one.pack()["notice"], "제작 접수대: 완성 1건, 실패 1건. 엔진이 오류로 멈췄습니다.")

    def test_old_requests_expire_with_a_notice(self):
        one = self.desk()
        self.assertEqual(one.take(wish(at="2026-12-26T10:00:00+09:00"), "f1")["result"], "expired")
        one.take(wish(), "f2")
        self.now += datetime.timedelta(hours=25)
        self.assertEqual(one.run(), {"expired": 2})
        self.assertIn("만료 2건", one.pack()["notice"])
        self.assertEqual(self.made, [])

    def test_private_or_unclear_requests_are_refused_and_their_words_dropped(self):
        one = self.desk()
        for n, text in enumerate((wish("portrait of patient Kim"), wish(more="연락처 010-1234-5678\n"), wish("호수"),
                                  wish(kind="음악"), wish(at="어제"), wish(at="2026-12-27T14:30:00"), wish("a <lora:x>"), "")):
            with self.subTest(n):
                self.assertEqual(one.take(text, f"f{n}")["result"], "refused")
        text = one.path.read_text(encoding="utf-8") + json.dumps(one.pack(), ensure_ascii=False)
        for word in ("Kim", "1234", "lora"):
            self.assertNotIn(word, text)
        one.run()
        self.assertEqual(self.made, [])

    def test_what_does_not_fit_the_time_waits(self):
        one = self.desk()
        one.take(wish(kind="영상"), "f1")
        self.assertEqual(one.run(minutes=20), {"waiting": 1})
        self.assertEqual(one.pack()["waiting"], 1)
        self.assertEqual(one.run(minutes=100), {"done": 1})

    def test_refuses_to_work_inside_the_public_checkout(self):
        with self.assertRaises(studio.Refused):
            desk.Desk(ROOT / "work")
        self.assertFalse((ROOT / "work").exists())


if __name__ == "__main__":
    unittest.main()
