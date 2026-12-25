import calendar
import json
import pathlib
import sys
import tempfile
import time
import unittest

ROOT = pathlib.Path(__file__).parents[1]
APP = ROOT / "prototypes" / "video-knowledge-archive"
sys.path.insert(0, str(APP))
import archive  # noqa: E402
import exchange  # noqa: E402
import issue_review  # noqa: E402

REAL = json.loads((APP / "public-test" / "WP6g1zump_o.json").read_text(encoding="utf-8"))
MARK = archive.fingerprint(REAL)[:12]
TEXT = f"""답변: Q-108-1
분석 해시 {MARK}. original: not_opened. 직접 확인 불가.
0-0 unverified: https://example.com/a (직접 확인 못함).
0-3 supported: https://example.com/b — 문서에 있음.
0-4 supported: 주소 없음
쉬운 설명: 도구 소개이다.
활용: 필요할 때 쓴다.
판정: rejected (원본 미열람). 다음 작업도 진행할 것."""


class IssueReview(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.base = pathlib.Path(folder.name)
        self.store = archive.Archive(self.base / "archive.db")
        self.key = self.store.take(REAL)["id"]
        self.at = "2026-12-25T16:36:21Z"
        clock = calendar.timegm(time.strptime(self.at, "%Y-%m-%dT%H:%M:%SZ")) + 600
        self.box = exchange.Exchange(self.base / "box", self.store, clock=lambda: clock)

    def receive(self, text=TEXT, app="chatgpt-codex-connector", key=None):
        comment = {"id": 1, "body": text, "created_at": self.at, "html_url": "https://github.com/x", "user": {"login": "me"},
                   "performed_via_github_app": {"slug": app}}
        return issue_review.receive(self.box, key or self.key, comment, "me")

    def review(self):
        return archive.Archive(self.base / "archive.db").get(self.key)  # read back as after a restart

    def fails(self, code, *args, **change):
        with self.assertRaises(archive.Bad) as caught:
            self.receive(*args, **change)
        self.assertEqual((caught.exception.code, self.review()["state"]), (code, "pending"))

    def test_filed_as_it_was_written(self):
        self.assertEqual(self.receive()["result"], "applied")
        view = self.review()
        got = view["analysis"]["review"]
        self.assertEqual((view["state"], got["plain"], got["use"]), ("rejected", "도구 소개이다.", "필요할 때 쓴다."))
        self.assertIn("원본 미열람", got["reviewer"])
        self.assertNotIn("다음 작업", got["notes"])
        # A check without an address is not a check.
        self.assertEqual([c["check"] for c in view["analysis"]["claims"]], ["unverified"] * 3 + ["supported", "unverified"])
        with self.assertRaises(archive.Bad):
            self.receive()

    def test_approval_without_the_original_does_not_count(self):
        for said in ("not_opened", "opened 또는 not_opened", ""):
            self.setUp()
            text = TEXT.replace("판정: rejected", "판정: approved").replace("original: not_opened", said)
            self.assertEqual(self.receive(text)["result"], "held")
            self.assertEqual(self.review()["state"], "pending")

    def test_unclear_or_foreign_answers_are_refused(self):
        self.fails("no_decision", TEXT.replace("판정: rejected", "판정: 보류"))
        self.fails("no_decision", TEXT + "\n판정: approved")
        self.fails("no_hash", TEXT.replace(MARK, "없음"))
        self.fails("mismatch", TEXT.replace(MARK, "0" * 12))
        self.fails("schema", TEXT + "\n0-9 supported: https://example.com/c")
        self.fails("reviewer", app="claude")

    def test_other_videos_are_not_reviewed_in_public(self):
        with self.assertRaises(archive.Bad) as caught:
            self.receive(key=self.store.add("https://youtu.be/AAAAAAAAAAA")["id"])
        self.assertEqual(caught.exception.code, "not_public_test")


if __name__ == "__main__":
    unittest.main()
