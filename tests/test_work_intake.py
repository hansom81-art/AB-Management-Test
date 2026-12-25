"""Checks the work record intake with made-up data only."""
import importlib.util
import json
import pathlib
import tempfile
import unittest

HERE = pathlib.Path(__file__).resolve().parent.parent / "prototypes" / "work-intake"
spec = importlib.util.spec_from_file_location("intake", HERE / "intake.py")
intake = importlib.util.module_from_spec(spec)
spec.loader.exec_module(intake)

DAY1, DAY2, DAY3 = (f"2026-03-0{n}T18:00:00+09:00" for n in (2, 3, 4))


def item(id, kind="conversation", at="2026-03-02T10:00:00+09:00", **more):
    base = {"id": id, "kind": kind, "class": "업무", "origin": "original", "at": at, "topic": "합성-펌프"}
    if kind == "photo":
        base["sha256"] = more.pop("sha256", "a" * 64)
    else:
        base["text"] = f"합성 기록 {id}"
    if kind == "call":
        del base["text"]
        base["call"] = {"summary": {"text": f"합성 통화 {id}"}}
    return {**base, **more}


class Case(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)
        self.path = pathlib.Path(self.dir.name)
        self.box = intake.Intake(self.path / "store" / "work.db")
        self.addCleanup(self.box.close)
        for source in ("chatgpt", "claude", "calls", "photos"):
            self.box.allow(source)

    def names(self):
        return sorted(i for r in self.box.records() for i in r["ids"])

    def raw(self):
        return "\n".join(self.box.db.iterdump())


class Taking(Case):
    def test_both_ais_reach_one_store(self):
        self.box.take("chatgpt", DAY1, "partial", [item("g1")])
        self.box.take("claude", DAY1, "partial", [item("c1")])
        self.assertEqual(self.names(), ["chatgpt:g1", "claude:c1"])

    def test_unapproved_or_revoked_source(self):
        with self.assertRaises(PermissionError):
            self.box.take("kakao", DAY1, "partial", [item("k1")])
        self.box.take("claude", DAY1, "partial", [item("c1")])
        self.box.allow("claude", False)
        self.assertEqual(self.names(), [])
        with self.assertRaises(PermissionError):
            self.box.take("claude", DAY2, "partial", [item("c2")])

    def test_same_snapshot_twice_changes_nothing(self):
        self.box.take("claude", DAY1, "full", [item("c1")])
        before = self.raw()
        got = self.box.take("claude", DAY1, "full", [item("c1")])
        self.assertEqual((got["same"], got["added"], got["removed"]), (1, 0, 0))
        self.assertEqual(self.raw(), before)

    def test_edit_wins_and_an_older_snapshot_does_not_undo_it(self):
        self.box.take("claude", DAY2, "partial", [item("c1", text="고친 글")])
        got = self.box.take("claude", DAY1, "partial", [item("c1", text="옛 글")])
        self.assertEqual(got["older"], 1)
        self.assertEqual(self.box.records()[0]["text"], "고친 글")

    def test_equal_text_on_two_dates_stays_two_records(self):
        self.box.take("claude", DAY2, "partial", [item("c1", text="같은 글"), item("c2", text="같은 글", at=DAY2)])
        self.assertEqual(len(self.box.records()), 2)

    def test_one_bad_item_fails_alone_and_removes_nothing(self):
        self.box.take("claude", DAY1, "full", [item("c1"), item("c2")])
        got = self.box.take("claude", DAY2, "full", [item("c1"), item("c3", at="2026-03-02T10:00:00"), {"id": "x"}])
        self.assertEqual([f["item"] for f in got["failed"]], [1, 2])
        self.assertEqual(self.names(), ["claude:c1", "claude:c2"])

    def test_store_inside_a_repository_is_refused(self):
        (self.path / ".git").mkdir()
        with self.assertRaises(PermissionError):
            intake.Intake(self.path / "a" / "work.db")


class Separation(Case):
    def test_only_plain_work_is_kept(self):
        items = [item("p", **{"class": "개인"}, text="비밀 저녁"), item("m", **{"class": "혼합"}, text="비밀 회의"),
                 item("h", **{"class": "보류"}, text="비밀 메모"), item("u", text="비밀 미정")]
        del items[-1]["class"]
        got = self.box.take("claude", DAY1, "partial", items)
        self.assertEqual((got["held"], self.names()), (4, []))
        self.assertNotIn("비밀", self.raw())
        self.assertEqual({r["reason"] for r in self.box.rows("SELECT reason FROM held")}, {"개인", "혼합", "보류"})

    def test_sensitive_text_is_held_wherever_it_hides(self):
        for n, more in enumerate([{"text": "900101-1234567"}, {"text": "010-1234-5678"}, {"text": "02-123-4567"}, {"text": "비밀번호: 합성"},
                                  {"text": "환자 이송"}, {"topic": "a@example.com"},
                                  {"facts": [{"type": "note", "text": "1234-5678-1234-5678",
                                              "status": "confirmed"}]}]):
            with self.subTest(more):
                self.assertEqual(self.box.take("claude", DAY1, "partial", [item(f"s{n}", **more)])["held"], 1)
        self.assertEqual(self.names(), [])
        self.assertNotIn("900101", self.raw())

    def test_sensitive_file_name_is_not_written_down(self):
        self.box.take("photos", DAY1, "partial", [item("01012345678.jpg", "photo")])
        self.assertNotIn("01012345678", self.raw())

    def test_record_reclassified_as_personal_leaves_the_store(self):
        self.box.take("claude", DAY1, "partial", [item("c1", text="지울 글")])
        self.box.take("claude", DAY2, "partial", [item("c1", text="지울 글", **{"class": "개인"})])
        self.assertNotIn("지울 글", self.raw())


class Removal(Case):
    def test_absence_counts_only_in_a_full_snapshot(self):
        self.box.take("claude", DAY1, "full", [item("c1"), item("c2")])
        self.box.take("claude", DAY2, "partial", [item("c1")])
        self.assertEqual(len(self.names()), 2)
        self.assertEqual(self.box.take("claude", DAY3, "full", [item("c1")])["removed"], 1)
        self.assertEqual(self.names(), ["claude:c1"])

    def test_sudden_mass_removal_waits(self):
        self.box.take("claude", DAY1, "full", [item(f"c{n}") for n in range(10)])
        got = self.box.take("claude", DAY2, "full", [])
        self.assertEqual((got["removal_waiting"], len(self.names())), (10, 10))

    def test_purge_covers_every_copy_and_is_permanent(self):
        self.box.take("photos", DAY1, "partial", [item("a.jpg", "photo")])
        self.box.take("chatgpt", DAY1, "partial", [item("img", "photo")])
        self.assertEqual(self.box.purge("photos", "a.jpg"), ["chatgpt:img", "photos:a.jpg"])
        self.box.take("photos", DAY2, "full", [item("a.jpg", "photo")])
        self.assertEqual(self.names(), [])


class Photos(Case):
    def test_folder_scan(self):
        folder = self.path / "photos"
        (folder / "합성-펌프").mkdir(parents=True)
        (folder / "합성-펌프" / "20260302_101500.jpg").write_bytes(b"one")
        (folder / "Screenshot_20260302_111500_App.jpg").write_bytes(b"two")
        (folder / "99999999_999999.png").write_bytes(b"three")
        (folder / "memo.txt").write_text("not a photo")
        (folder / "link.jpg").symlink_to(folder / "memo.txt")
        found = {i["id"]: i for i in intake.scan_photos(folder)}
        self.assertEqual(len(found), 3)
        first = found["합성-펌프/20260302_101500.jpg"]
        self.assertEqual((first["topic"], first["at"]), ("합성-펌프", "2026-03-02T10:15:00+09:00"))
        self.assertIsNone(found["99999999_999999.png"]["at"])
        self.assertEqual(self.box.take("photos", DAY1, "full", list(found.values()))["added"], 3)

    def test_same_photo_from_two_places_is_one_record(self):
        self.box.take("photos", DAY1, "partial", [item("a.jpg", "photo")])
        self.box.take("chatgpt", DAY1, "partial", [item("img", "photo", at=None)])
        [record] = self.box.records()
        self.assertEqual(record["ids"], ["chatgpt:img", "photos:a.jpg"])
        self.assertIsNotNone(record["at"])

    def test_resized_copy_is_not_merged(self):
        self.box.take("photos", DAY1, "partial", [item("a.jpg", "photo")])
        self.box.take("claude", DAY1, "partial", [item("img", "photo", sha256="b" * 64)])
        self.assertEqual(len(self.box.records()), 2)


class Linking(Case):
    def calls(self, *more):
        self.box.take("calls", DAY1, "partial", [item("t1", "call"), *more])

    def test_reference_beats_time(self):
        self.calls(item("t2", "call"))
        self.box.take("claude", DAY1, "partial", [item("c1", topic=None, at=None, refs=["calls:t2"])])
        self.assertEqual(self.box.links()[0], [{"id": "claude:c1", "call": "calls:t2", "basis": "출처 ID"}])

    def test_topic_and_time_with_one_candidate(self):
        self.calls(item("t2", "call", topic="다른 업무"))
        self.box.take("photos", DAY1, "partial", [item("a.jpg", "photo")])
        self.assertEqual(self.box.links()[0][0]["basis"], "업무 주제와 시각")

    def test_uncertain_links_wait(self):
        self.calls(item("t2", "call", at="2026-03-02T11:00:00+09:00"))
        self.box.take("photos", DAY1, "partial", [
            item("two.jpg", "photo", sha256="1" * 64), item("time.jpg", "photo", sha256="2" * 64, topic=None),
            item("none.jpg", "photo", sha256="3" * 64, at=None), item("far.jpg", "photo", sha256="4" * 64,
                                                                      at="2026-03-20T10:00:00+09:00")])
        sure, waiting = self.box.links()
        waiting = [w for w in waiting if w["id"].startswith("photos")]
        self.assertEqual(sure, [])
        self.assertEqual({w["id"]: (w["reason"], len(w["candidates"])) for w in waiting}, {
            "photos:two.jpg": ("후보가 여러 개", 2), "photos:time.jpg": ("시각만 가까움", 2)})

    def test_users_answer_is_final(self):
        self.calls()
        self.box.take("photos", DAY1, "partial", [item("a.jpg", "photo")])
        self.box.decide("photos:a.jpg", "calls:t1", False)
        self.assertEqual(self.box.links()[0], [])
        self.box.decide("calls:t1", "photos:a.jpg", True)
        self.assertEqual(self.box.links()[0][0]["basis"], "사용자 확인")

    def test_the_same_call_from_two_recorders_is_pointed_out(self):
        self.calls(item("t2", "call"))
        self.assertEqual(self.box.links()[1][0]["reason"], "같은 통화일 수 있음")
        self.box.decide("calls:t1", "calls:t2", False)
        self.assertEqual(self.box.links()[1], [])


class Works(Case):
    def test_each_path_stands_alone(self):
        for source, kind in (("calls", "call"), ("photos", "photo"), ("claude", "conversation"), ("claude", "memo"),
                             ("chatgpt", "recording")):
            with self.subTest(kind):
                self.box.take(source, DAY1, "partial", [item(kind, kind)])
                self.assertEqual(self.box.works()[f"{source}:{kind}"], {"합성-펌프": "업무 ID"})
                self.box.purge(source, kind)

    def test_work_follows_a_reference_but_not_time(self):
        self.box.take("claude", DAY1, "partial", [item("c1"), item("c2", topic=None, refs=["claude:c1"]),
                                                  item("c3", topic=None)])
        works = self.box.works()
        self.assertEqual((works["claude:c2"], works["claude:c3"]), ({"합성-펌프": "출처 ID"}, {}))

    def test_user_can_set_and_undo_a_work(self):
        self.box.take("claude", DAY1, "partial", [item("c1")])
        self.box.decide("claude:c1", "work:합성-펌프", False)
        self.box.decide("claude:c1", "work:합성-배관", True)
        self.assertEqual(self.box.works()["claude:c1"], {"합성-배관": "사용자 확인"})


class Spoken(Case):
    def test_only_a_declaration_at_the_start_counts(self):
        self.assertEqual(intake.declared("업무 관련 음성이야. 펌프 점검. 업무 음성 끝. 저녁 약속"), "펌프 점검.")
        self.assertEqual(intake.declared("업무 메모야 받침 주문"), "받침 주문")
        for text in ("업무 관련 음성이 아니야. 저녁 약속", "저녁 약속. 업무 관련 음성이야", "펌프 점검", "업무 관련 음성이야"):
            self.assertIsNone(intake.declared(text), text)

    def test_relative_days_count_from_the_korean_day_of_recording(self):
        late = intake.epoch("2026-03-02T15:30:00+00:00")  # Tuesday 3 March, 00:30 in Korea
        for said, day in {"내일 두 시": "2026-03-04", "이번 주 금요일": "2026-03-06", "다음 주 월요일": "2026-03-09",
                          "10일 뒤": "2026-03-13", "2026년 4월 1일": "2026-04-01", "모레까지": "2026-03-05"}.items():
            self.assertEqual(intake.resolve_day(said, late), day, said)
        for said in ("금요일", "월말", "4월 1일", "조만간", "내일이나 모레", "110010일 뒤"):
            self.assertIsNone(intake.resolve_day(said, late), said)

    def test_unclear_details_are_never_confirmed(self):
        at = intake.epoch("2026-03-02T10:00:00+09:00")

        def read(**fact):
            return intake.read_fact({"text": "합성", "status": "confirmed", **fact}, at)
        self.assertEqual(read(type="meeting", said="금요일")["status"], "tentative")
        self.assertEqual(read(type="price", amount=100)["status"], "tentative")
        self.assertEqual(read(type="price", amount=100, unit="원/개")["status"], "confirmed")
        clash = read(type="meeting", said="내일", date="2026-03-09")
        self.assertEqual((clash["date"], clash["status"], clash["conflict"]), (None, "tentative", True))
        for bad in ({"type": "phone"}, {"type": "note", "extra": 1}, {"type": "price", "amount": "비쌈"},
                    {"type": "meeting", "date": "3월"}):
            with self.assertRaises(ValueError):
                read(**bad)


class Delivery(Case):
    """Reads our file with #64's own code, so a change on either side is noticed."""

    def setUp(self):
        super().setUp()
        spec = importlib.util.spec_from_file_location("calls", HERE.parent / "call-log" / "calls.py")
        self.app = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.app)

    def show(self):
        self.box.deliver(self.path / "inbox", self.path / "records.json")
        self.records = json.loads((self.path / "records.json").read_text(encoding="utf-8"))
        return self.app.build(self.path / "inbox")

    def test_app_reads_it_without_complaint(self):
        self.box.take("calls", DAY1, "full", [
            item("t1", "call", call={"company": "합성설비", "summary": {"text": "점검 협의"}, "followups": [
                {"text": "사진 보내기", "state": "open", "due": {"status": "tentative", "said": "이번 주"}},
                {"text": "010-1234-5678로 연락", "state": "open"}]}),
            item("t2", "call", **{"class": "혼합"}, at=DAY1, call={
                "summary": {"text": "업무 부분", "scope": "business"}, "decisions": [{"text": "비밀 약속"}]}),
            item("t3", "call", **{"class": "개인"}, at=DAY1, call={"summary": {"text": "비밀 통화"}}),
            item("t4", "call", **{"class": "보류"}, at=DAY1, call={"summary": {"text": "비밀 미정"}})])
        view = self.show()
        self.assertEqual((view["problems"], view["failed_batches"], len(view["calls"]), len(view["held"])),
                         ([], 0, 2, 1))
        self.assertEqual(view["data_at"], DAY1)
        everything = self.raw() + json.dumps([view, self.records], ensure_ascii=False)
        self.assertNotIn("비밀", everything)
        self.assertNotIn("010-1234", everything)

    def test_edit_raises_the_revision_and_removal_reaches_the_app(self):
        self.box.take("calls", DAY1, "full", [item("t1", "call"), item("t2", "call", at=DAY1)])
        first = self.show()["calls"]
        self.box.take("calls", DAY2, "full", [item("t1", "call", call={"summary": {"text": "고침"}})])
        [left] = self.show()["calls"]
        self.assertEqual((len(first), left["summary"]), (2, "고침"))
        self.assertEqual(json.loads((self.path / "inbox/work-intake.json").read_text())["calls"][0]["revision"], 2)

    def test_work_without_any_call(self):
        self.box.take("photos", DAY1, "full", [item("a.jpg", "photo")])
        self.assertEqual(self.show()["calls"], [])
        self.assertEqual(list((self.path / "inbox").glob("*.json")), [])
        self.assertEqual(len(intake.pick(self.records, work="합성-펌프")), 1)

    def test_views_by_day_work_source_and_detail(self):
        price = {"type": "price", "text": "받침", "status": "confirmed", "amount": 3, "unit": "원/개"}
        self.box.take("calls", DAY1, "full", [item("t1", "call")])
        self.box.take("claude", DAY1, "partial", [item("v1", "memo", origin="transcript", facts=[price]),
                                                  item("c1", topic=None, at=DAY3)])
        self.show()
        count = lambda **by: len(intake.pick(self.records, **by))
        self.assertEqual((count(day="2026-03-02"), count(work="합성-펌프"), count(source="claude"), count(fact="price")),
                         (2, 2, 2, 1))
        self.assertEqual([w["reason"] for w in self.records["waiting"]], ["업무를 알 수 없음"])
        self.assertEqual(self.records["records"][-1]["day"], "2026-03-04")

    def test_records_file_may_not_sit_in_the_apps_inbox(self):
        with self.assertRaises(ValueError):
            self.box.deliver(self.path / "inbox", self.path / "inbox" / "records.json")


if __name__ == "__main__":
    unittest.main()
