import copy
import json
import pathlib
import re
import subprocess
import sys
import tempfile
import unittest

ROOT = pathlib.Path(__file__).parents[1]
HERE = ROOT / "prototypes" / "work-journal"
sys.path.insert(0, str(HERE))
import daily  # noqa: E402

INBOX = {p.name: p.read_text("utf-8") for p in sorted((HERE / "synthetic" / "inbox").glob("*.json"))}
SHARED = json.loads((HERE / "synthetic" / "shared.json").read_text("utf-8"))


def entry(**change):
    return {"id": "e1", "op": "new", "turns": [1], "source": "text", "area": "work", "title": "합성 점검", "stage": "planned",
            "said": "합성 점검을 하기로 했어", "place": None, "equipment": None, "company": None, "symptom": None, "action": None,
            "result": None, "by": None, "owner": None, "occurred": None, "completed": None, "due": None, "confidence": "high", **change}


def packet(*entries, day="2026-03-04", part=1, **change):
    data = {"schema": "work-journal/1", "synthetic": True, "day": day, "part": part, "final": True, "turns": [1, 1],
            "skipped": {}, "entries": list(entries), **change}
    return {f"journal-{day}-{part:03}.json": json.dumps(data, ensure_ascii=False)}


def one(*entries, **change):
    state = daily.build(packet(*entries, **change))
    assert not state["failures"], state["failures"]
    return state["records"][0]


class EndToEnd(unittest.TestCase):
    """The files in synthetic/inbox were written by an AI that saw only the instructions and the made-up messages."""

    def setUp(self):
        self.state = daily.build(INBOX)
        self.by = {r["title"]: r for r in self.state["records"]}

    def test_every_message_is_accounted_for_and_private_ones_leave_only_a_count(self):
        self.assertEqual(self.state["failures"], [])
        self.assertTrue(all(d["complete"] for d in self.state["days"]))
        self.assertEqual(self.state["days"][0]["skipped"], {"chat": 1, "personal": 2, "sensitive": 1})
        everything = json.dumps([self.state, daily.workspace(self.state, SHARED), list(INBOX.values())], ensure_ascii=False)
        for word in ("영화", "허리", "운동", "캠핑", "0000"):
            self.assertNotIn(word, everything)

    def test_quotes_come_from_the_conversation(self):
        chat = (HERE / "synthetic" / "chat.md").read_text("utf-8")
        for e in json.loads(INBOX["journal-2026-03-04-001.json"])["entries"]:
            self.assertIn(e["said"], chat)

    def test_the_file_chatgpt_saved_gives_the_same_work(self):  # synthetic/gpt: downloaded from Drive unchanged (#169)
        name = "journal-2026-03-04-001.json"
        text = (HERE / "synthetic" / "gpt" / name).read_text("utf-8")
        chat = (HERE / "synthetic" / "chat.md").read_text("utf-8")
        for e in json.loads(text)["entries"]:
            self.assertIn(e["said"], chat)
        state = daily.build({**INBOX, name: text})
        self.assertEqual((state["failures"], state["held"], state["days"]), ([], [], self.state["days"]))
        same = ("area", "stage", "place", "equipment", "company", "by", "owner")
        self.assertEqual({r["title"]: [r[k] for k in same] + [(r["due"] or {}).get("date")] for r in state["records"]},
                         {t: [r[k] for k in same] + [(r["due"] or {}).get("date")] for t, r in self.by.items()})
        # It wrote "오늘" as the day of completion, which the message does not say.
        self.assertIsNone(state["records"][0]["completed"]["date"])

    def test_mention_plan_and_completion_stay_apart(self):
        self.assertEqual({t: r["stage"] for t, r in self.by.items()}, {
            "3층 회의실 냉방기 소음": "done", "창고 선반 정리": "planned", "급수펌프 점검": "planned",
            "비품 재고 알림 프로그램": "doing", "복도 전등 교체": "done", "지하 기계실 배관 누수 의심": "mentioned"})
        first = daily.build({k: v for k, v in INBOX.items() if "03-04" in k})
        light = next(r for r in first["records"] if r["title"] == "복도 전등 교체")
        self.assertEqual((light["stage"], light["owner"]), ("mentioned", None))
        self.assertIsNone(self.by["비품 재고 알림 프로그램"]["due"]["date"])

    def test_a_changed_date_from_another_day_waits_for_a_person(self):
        pump = self.by["급수펌프 점검"]
        self.assertEqual(pump["owner"], "팀원 B")
        self.assertIn("예정일 상충: 2026-03-09 / 2026-03-10", pump["notes"])

    def test_the_app_carries_exactly_this_result(self):
        made = daily.module(daily.workspace(self.state, SHARED))
        self.assertEqual((ROOT / "docs" / "workspace" / "journal.js").read_text("utf-8"), made, "docs/work-journal.md의 명령을 실행하세요")

    def test_only_approved_records_reach_the_team_and_without_quotes(self):
        team = json.dumps(daily.workspace(self.state, SHARED), ensure_ascii=False)
        self.assertNotIn("창고 선반", team)
        self.assertNotIn("금요일쯤", team)
        self.assertNotIn("said", team)
        self.assertEqual(daily.workspace(self.state, {})["work"], [])

    def test_a_plan_is_not_listed_as_an_action_taken(self):
        pump = next(r for r in daily.workspace(self.state, SHARED)["work"] if r["title"] == "급수펌프 점검")
        self.assertEqual(pump["actions"], [])
        self.assertIn("할 일: 점검", pump["summary"])


class Rules(unittest.TestCase):
    def test_same_result_however_often_and_in_whatever_order(self):
        self.assertEqual(daily.build(INBOX), daily.build(dict(reversed(INBOX.items()))))

    def test_a_missing_file_or_message_is_reported_and_heals(self):
        rest = {k: v for k, v in INBOX.items() if not k.endswith("03-05-001.json")}
        day = daily.build(rest)["days"][1]
        self.assertEqual((day["missing_parts"], day["missing_turns"], day["complete"]), ([1], [1, 2, 3, 4], False))
        self.assertTrue(daily.build(INBOX)["days"][1]["complete"])
        day = daily.build(packet(entry(), turns=[1, 3]))["days"][0]
        self.assertEqual((day["missing_turns"], day["complete"]), ([2, 3], False))
        self.assertFalse(daily.build(packet(entry(), final=False))["days"][0]["complete"])

    def test_one_bad_file_or_entry_does_not_stop_the_rest(self):
        files = {**packet(entry(), entry(id="e2", stage="끝")), "journal-2026-03-05-001.json": "{", "메모.json": "{}",
                 **packet(entry(id="r1"), day="2026-03-06", synthetic=False)}
        state = daily.build(files)
        self.assertEqual(len(state["records"]), 1)
        self.assertEqual([f["reason"] for f in state["failures"]], ["JSON이 아님", "합성 자료가 아님", "파일 이름 형식", "상태"])
        self.assertNotIn("메모", json.dumps(state, ensure_ascii=False))

    def test_sensitive_words_keep_the_whole_entry_out(self):
        state = daily.build(packet(entry(action="010-0000-0000으로 전화"), entry(id="e2", title="환자 이송")))
        self.assertEqual((state["records"], len(state["held"])), ([], 2))
        self.assertNotIn("0000", json.dumps(state))
        self.assertTrue(state["days"][0]["complete"])

    def test_done_needs_a_plain_statement(self):
        for change in ({"said": "점검 다 됐나?"}, {"said": "끝난 것 같은데"}, {"source": "photo"}, {"confidence": "low"}):
            self.assertEqual(one(entry(**{"stage": "done", "said": "점검 끝났어", **change}))["stage"], "mentioned", change)
        self.assertEqual(one(entry(stage="done", said="점검 끝났어"))["stage"], "done")

    def test_people_are_never_guessed(self):
        for said, owner, want in (("담당은 팀원 B야", "팀원 B", "팀원 B"), ("점검하기로 했어", "팀원 B", None),
                                  ("팀원 B가 하는 것 같던데", "팀원 B", None), ("내가 할게", "내가", "본인"), ("점검 내용 공유해", "나", None)):
            self.assertEqual(one(entry(said=said, owner=owner))["owner"], want, said)

    def test_dates(self):
        for said, date, want in (("내일", "2026-03-05", "2026-03-05"), ("내일", "2026-03-06", None), ("금요일쯤", "2026-03-06", None),
                                 ("3월 10일", "2026-03-10", "2026-03-10"), ("9월 10일", "2026-09-10", None),
                                 ("월말", None, None), ("2월 30일", None, None)):
            record = one(entry(said=said, due={"said": said, "date": date}))
            self.assertEqual(record["due"]["date"], want, said)
            self.assertEqual(bool(record["notes"]), want is None, said)
        self.assertEqual(one(entry(said="1월 2일", due={"said": "1월 2일", "date": "2027-01-02"}), day="2026-12-30")["due"]["date"], "2027-01-02")

    def test_repeats_corrections_and_cancellations(self):
        due = {"said": "내일 두 시", "date": "2026-03-05", "time": "14:00"}
        fixed = one(entry(said="내일 두 시", due=due), {"id": "e2", "op": "fix", "target": "e1", "turns": [1], "said": "모레로 바꿔줘",
                                    "due": {"said": "모레", "date": "2026-03-06"}})
        self.assertEqual(fixed["due"]["date"], "2026-03-06")
        self.assertEqual(fixed["steps"][1]["changed"]["due"][0]["date"], "2026-03-05")
        self.assertTrue(any("시각 확인" in n for n in fixed["notes"]))
        drop = {"id": "e9", "op": "drop", "title": "합성 점검", "turns": [1], "said": "취소"}
        files = {**packet(entry()), **packet(drop, day="2026-03-05")}
        self.assertEqual((daily.build(files)["records"], daily.build(files)["dropped"]), ([], ["e1"]))
        lost = daily.build(packet({**drop, "title": "없는 업무"}))
        self.assertEqual((lost["failures"][0]["reason"], lost["days"][0]["missing_turns"]), ("고칠 항목을 찾지 못함", [1]))
        self.assertEqual(daily.build(packet(entry(), entry()))["failures"][0]["reason"], "같은 id가 이미 있음")

    def test_two_names_for_one_machine_are_pointed_out_not_joined(self):
        state = daily.build(packet(entry(equipment="펌프"), entry(id="e2", title="펌프 고장", equipment="펌프"),
                                   entry(id="e3", title="합성 점검", equipment="송풍기")))
        self.assertEqual(len(state["records"]), 3)
        self.assertTrue(state["records"][1]["notes"])

    def test_a_day_that_was_not_said_is_not_a_date(self):
        due = {"said": "내일", "date": "2026-03-05"}
        self.assertEqual(one(entry(said="합성 점검은 내일 하기로 했어", due=due))["due"]["date"], "2026-03-05")
        record = one(entry(due=due))
        self.assertIsNone(record["due"]["date"])
        self.assertEqual(daily.app_state(record), "review")

    def test_done_then_doing_again_asks(self):
        record = one(entry(stage="done", said="점검 끝났어"), entry(id="e2", stage="doing", said="점검 아직 하는 중"))
        self.assertEqual((record["stage"], daily.app_state(record)), ("mentioned", "review"))

    def test_the_folder_is_only_read(self):
        with tempfile.TemporaryDirectory() as tmp:
            box = pathlib.Path(tmp) / "in"
            box.mkdir()
            for name, text in INBOX.items():
                (box / name).write_text(text, "utf-8")
            before = {p.name: p.read_bytes() for p in box.iterdir()}
            command = [sys.executable, str(HERE / "daily.py"), str(box)]
            self.assertEqual(subprocess.run([*command, tmp + "/out"], capture_output=True).returncode, 0)
            self.assertEqual({p.name: p.read_bytes() for p in box.iterdir()}, before)
            self.assertEqual(subprocess.run([*command, str(box)], capture_output=True).returncode, 2)
            kept = json.loads(pathlib.Path(tmp, "out", "current.json").read_text("utf-8"))["records"]
            self.assertNotIn("3층 회의실 냉방기 소음", [r["title"] for r in kept])

    def test_the_example_in_the_instructions_is_the_format(self):
        text = (HERE / "instructions.md").read_text("utf-8")
        example = json.loads(re.search(r"\[파일 형식\]\n(\{.*?\]\})\n", text, re.S)[1])
        self.assertEqual(set(example), daily.HEAD)
        self.assertEqual(set(example["entries"][0]) | {"target"}, daily.FIELDS)
        example = copy.deepcopy({**example, "synthetic": True})
        example["entries"][0]["said"] = "오늘 냉방기 소음 처리 끝냈어"
        state = daily.build({"journal-2026-12-26-001.json": json.dumps(example)})
        self.assertEqual((state["failures"], state["records"][0]["occurred"]["date"]), ([], "2026-12-26"))


if __name__ == "__main__":
    unittest.main()
