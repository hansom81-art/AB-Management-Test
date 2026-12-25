import copy
import json
import pathlib
import sys
import tempfile
import unittest

ROOT = pathlib.Path(__file__).parents[1]
APP = ROOT / "prototypes" / "call-log"
sys.path.insert(0, str(APP))
import calls  # noqa: E402


def call(ref="syn-0001", revision=1, **changes):
    made = {"ref": ref, "revision": revision, "kind": "business", "started_at": "2026-12-24T10:00:00+09:00",
            "company": "가온기기", "contact": "담당 가", "summary": {"text": "납품 일정 논의"},
            "decisions": [{"text": "1층부터 설치"}],
            "requests": [{"text": "견적서 요청", "state": "open", "by": "them"}],
            "followups": [{"text": "견적서 보내기", "state": "open", "owner": "나",
                           "due": {"status": "confirmed", "date": "2026-12-28"}}]}
    made.update(changes)
    return made


def batch(*made, at="2026-12-24T12:00:00+09:00", **changes):
    return {"schema": "call-batch/1", "synthetic": True, "generated_at": at, "calls": list(made), **changes}


class CallStore(unittest.TestCase):
    def view(self, *batches):
        with tempfile.TemporaryDirectory() as tmp:
            for i, b in enumerate(batches):
                text = b if isinstance(b, str) else json.dumps(b, ensure_ascii=False)
                pathlib.Path(tmp, f"{i:03}.json").write_text(text, encoding="utf-8")
            return calls.build(pathlib.Path(tmp))

    def codes(self, view):
        return [(p["ref"], p["code"]) for p in view["problems"]]

    def test_reads_a_call(self):
        view = self.view(batch(call()))
        self.assertEqual((view["schema"], view["synthetic"], view["problems"]), ("call-view/1", True, []))
        got = view["calls"][0]
        self.assertEqual(got["summary"], "납품 일정 논의")
        self.assertEqual(got["decisions"], ["1층부터 설치"])
        self.assertEqual(got["followups"][0]["due"], {"status": "confirmed", "date": "2026-12-28", "said": None})
        self.assertIsNone(got["requests"][0]["due"])

    def test_repeated_delivery_is_kept_once(self):
        view = self.view(batch(call()), batch(call(), call("syn-0002")), batch(call()))
        self.assertEqual(sorted(c["ref"] for c in view["calls"]), ["syn-0001", "syn-0002"])
        self.assertEqual(view["problems"], [])

    def test_newest_revision_wins_in_any_order(self):
        old, new = call(), call(revision=2, summary={"text": "고친 요약"})
        for order in ((old, new), (new, old)):
            view = self.view(*(batch(c) for c in order))
            self.assertEqual([c["summary"] for c in view["calls"]], ["고친 요약"])

    def test_same_revision_with_other_content_is_reported(self):
        view = self.view(batch(call()), batch(call(summary={"text": "다른 요약"})))
        self.assertEqual(view["calls"][0]["summary"], "납품 일정 논의")
        self.assertEqual(self.codes(view), [("syn-0001", "conflict")])
        fixed = self.view(batch(call()), batch(call(summary={"text": "다른 요약"})), batch(call(revision=2)))
        self.assertEqual(fixed["problems"], [])

    def test_broken_update_keeps_the_old_call_and_says_so(self):
        view = self.view(batch(call()), batch(call(revision=2, started_at="어제")))
        self.assertTrue(view["calls"][0]["outdated"])
        self.assertEqual(self.codes(view), [("syn-0001", "time")])
        self.assertFalse(self.view(batch(call()))["calls"][0]["outdated"])

    def test_one_bad_call_does_not_block_the_others(self):
        view = self.view(batch(call("syn-0002", transcript="전사 전문"), call(), 5))
        self.assertEqual([c["ref"] for c in view["calls"]], ["syn-0001"])
        self.assertEqual(self.codes(view), [("syn-0002", "field"), (None, "format")])
        self.assertNotIn("전사 전문", json.dumps(view, ensure_ascii=False))

    def test_unreadable_batches(self):
        good = batch(call())
        for bad in ("{", "[]", "[" * 100000, batch(call("syn-0002"), schema="other"), batch(calls=5),
                    batch(call("syn-0002"), synthetic=False), batch(call("syn-0002"), at="2026-12-24T12:00:00")):
            view = self.view(good, bad)
            self.assertEqual(view["failed_batches"], 1, str(bad)[:80])
            self.assertEqual([c["ref"] for c in view["calls"]], ["syn-0001"])
            self.assertEqual(view["data_at"], good["generated_at"])

    def test_data_time_is_the_newest_good_batch(self):
        view = self.view(batch(call(), at="2026-12-24T12:00:00+09:00"), batch(at="2026-12-24T04:00:00Z"))
        self.assertEqual(view["data_at"], "2026-12-24T13:00:00+09:00")
        empty = self.view()
        self.assertEqual((empty["data_at"], empty["calls"]), (None, []))

    def test_personal_calls_leave_no_trace(self):
        view = self.view(batch(call(), {"ref": "syn-0009", "revision": 1, "kind": "personal"}))
        self.assertNotIn("syn-0009", json.dumps(view))
        self.assertEqual(view["problems"], [])

    def test_reclassified_as_personal_disappears_and_stays_away(self):
        gone = {"ref": "syn-0001", "revision": 2, "kind": "personal"}
        for order in ((call(), gone), (gone, call())):
            self.assertEqual(self.view(*(batch(c) for c in order))["calls"], [])
        # Same revision, two answers: the one that hides wins.
        self.assertEqual(self.view(batch(call()), batch({**gone, "revision": 1}))["calls"], [])

    def test_personal_content_in_the_input_is_warned_about(self):
        view = self.view(batch(call("syn-0009", kind="personal", summary={"text": "가족 이야기"})))
        self.assertEqual(self.codes(view), [(None, "private")])
        self.assertNotIn("가족", json.dumps(view, ensure_ascii=False))

    def test_undecided_calls_show_only_that_they_exist(self):
        held = {"ref": "syn-0003", "revision": 1, "kind": "unsure", "started_at": "2026-12-24T09:00:00+09:00"}
        view = self.view(batch(held))
        self.assertEqual(view["calls"], [])
        self.assertEqual(view["held"], [{"ref": "syn-0003", "at": "2026-12-24T09:00:00+09:00"}])

    def test_mixed_call_keeps_only_items_marked_business(self):
        view = self.view(batch(call(kind="mixed", summary={"text": "섞인 요약"},
                                    decisions=[{"text": "납품 확정", "scope": "business"},
                                               {"text": "가족 모임", "scope": "personal"}],
                                    requests=[], followups=[])))
        got = view["calls"][0]
        self.assertEqual((got["summary"], got["decisions"], got["withheld"]), (None, ["납품 확정"], 2))
        self.assertNotIn("가족", json.dumps(view, ensure_ascii=False))

    def test_mixed_call_without_business_items_is_held(self):
        view = self.view(batch(call(kind="mixed")))
        self.assertEqual((view["calls"], [h["ref"] for h in view["held"]]), ([], ["syn-0001"]))

    def test_sensitive_items_are_withheld(self):
        for text in ("010-1234-5678로 전화", "+82 10 1234 5678", "02-123-4567", "900101-1234567",
                     "a.b@example.com", "환자번호 12345", "등록번호: 778899", "1234-5678-9012-3456", "０１０-1234-5678"):
            view = self.view(batch(call(decisions=[{"text": text}])))
            self.assertEqual((view["calls"][0]["decisions"], view["calls"][0]["withheld"]), ([], 1), text)
        view = self.view(batch(call(decisions=[{"text": "제삼자 사정", "sensitive": True}],
                                    contact="담당 010-1234-5678")))
        self.assertEqual((view["calls"][0]["decisions"], view["calls"][0]["contact"], view["calls"][0]["withheld"]),
                         ([], None, 2))
        for text in ("2026-12-28까지 1,200,000원", "모델 X-1200 30대", "오후 2시 30분"):
            self.assertEqual(self.view(batch(call(decisions=[{"text": text}])))["calls"][0]["decisions"], [text])

    def test_sensitive_text_in_a_due_note_or_owner(self):
        for change in ({"owner": "010-1234-5678"},
                       {"due": {"status": "tentative", "said": "010-1234-5678로 확인"}}):
            item = {"text": "보내기", "state": "open", **change}
            view = self.view(batch(call(followups=[item])))
            self.assertEqual((view["calls"][0]["followups"], view["calls"][0]["withheld"]), ([], 1))

    def test_refs_must_be_opaque(self):
        for ref in ("01012345678", "call-01012345678", "통화 홍길동", "a", None, 7, "x" * 65):
            view = self.view(batch(call(ref)))
            self.assertEqual((view["calls"], self.codes(view)), ([], [(None, "ref")]), ref)
        self.assertEqual(len(self.view(batch(call("syn-20260101012345678")))["calls"]), 1)

    def test_wrong_values_are_refused(self):
        due = lambda **d: {"followups": [{"text": "가", "state": "open", "due": d}]}
        for code, change in (("field", {"kind": "etc"}), ("field", {"revision": True}), ("field", {"revision": 0}),
                             ("field", {"audio": "a.m4a"}), ("field", {"decisions": "글"}),
                             ("field", {"summary": {"text": "가" * 501}}), ("field", {"summary": "글"}),
                             ("field", {"followups": [{"text": "가"}]}), ("field", {"company": 3}),
                             ("field", {"requests": [{"text": "가", "state": "open", "by": "someone"}]}),
                             ("field", {"decisions": [{"text": "가", "phone": "비밀"}]}),
                             ("due", due(status="confirmed")), ("due", due(status="confirmed", date="2026-02-30")),
                             ("due", due(status="maybe")), ("due", due(status="tentative")),
                             ("due", due(status="confirmed", date="20261228")),
                             ("time", {"started_at": "2026-12-24T10:00:00"}), ("time", {"started_at": None})):
            view = self.view(batch(call(**change)))
            self.assertEqual((view["calls"], [p["code"] for p in view["problems"]]), ([], [code]), change)

    def test_input_is_not_changed(self):
        given = call()
        before = copy.deepcopy(given)
        calls.read_call(given)
        self.assertEqual(given, before)


if __name__ == "__main__":
    unittest.main()
