"""Made-up transcripts → classified → day records → shared calendar and tasks → read again, with everything that can go wrong between."""
import json
import pathlib
import subprocess
import sys
import tempfile
import unittest

ROOT = pathlib.Path(__file__).parents[1]
SOURCE = ROOT / "prototypes" / "work-records"
sys.path.insert(0, str(SOURCE))
import call_sync  # noqa: E402

FILES = sorted((SOURCE / "synthetic" / "transcripts").glob("*.txt"))
READ = json.loads((SOURCE / "synthetic" / "extracted.json").read_text())  # what an AI session answered to calls.txt for them
NOW = "2026-12-23T09:00:00+09:00"
APP = """import { createRequire } from "node:module";
const { world, OWNER } = createRequire(process.cwd() + "/tests/x.cjs")("./shared_schedule_world.cjs");
const R = await import(process.cwd() + "/docs/workspace/records.js"), S = await import(process.cwd() + "/docs/workspace/schedule.js");
const w = world("work-records"); w.as(OWNER).setup();
const shared = w.other["SHARED-SCHEDULE-SYNTHETIC"] = { shared: new Set([OWNER]), tabs: { "기록": [Object.values(S.PLAN_COLUMNS)], "팀원": [["계정", "이름", "역할"], [OWNER, "팀원 A", "관리자"]] } };
w.tabs["설정"][4][1] = "https://example.com/d/SHARED-SCHEDULE-SYNTHETIC/edit";
for (const rows of JSON.parse(process.argv[1])) { w.tabs["기록"].push(...rows); w.as(OWNER).sync(); w.as(OWNER).sync(); }
const all = JSON.parse(w.as(OWNER).recordRead("")), { days, odd } = R.replayDays(all.ops, all.real);
console.log(JSON.stringify({ odd, held: [...days.values()].flatMap(d => d.runs.flatMap(r => r.held)), calls: Object.fromEntries([...days].map(([d, x]) => [d, x.calls])),
  items: [...days.values()].flatMap(R.itemsOf), left: R.searchDays(days, { left: "1" }).filter(i => i.type === "todo").map(i => i.title),
  plans: [...S.replay(S.opsOf(shared.tabs["기록"])).events.values()].map(e => [e.title, e.start, e.state]), written: shared.tabs["기록"].length - 1 }));"""


class Folder:
    def __init__(self, files):
        self.files = {f.name: [f.read_text(), "2026-12-22T10:00:00Z"] for f in files}

    def list(self):
        return [{"id": f"id-{n}", "name": n, "modified": v[1]} for n, v in reversed(self.files.items())]  # Drive gives the newest first

    def text(self, id):
        return self.files[id[3:]][0]


class Sheet:
    """before / after: errors to raise around the next writes."""
    def __init__(self):
        self.data, self.before, self.after, self.down = [], [], [], None

    def read(self):
        if self.down:
            raise self.down
        return [list(r) for r in self.data]

    def append(self, rows):
        if self.before:
            raise self.before.pop()
        self.data += [list(r) for r in rows]
        if self.after:
            raise self.after.pop()


class CallSync(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.home, self.sheet, self.folder = pathlib.Path(tmp.name), Sheet(), Folder(FILES)
        self.answers, self.asked = json.loads(json.dumps(READ)), []
        self.known = {}

    def extract(self, text, known):
        name = next(n for n, v in self.folder.files.items() if v[0] == text)
        self.asked.append(name)
        self.known[name] = [t for _, t, _ in known]
        made = self.answers[name]
        if isinstance(made, Exception):
            raise made
        return made

    def go(self):
        self.asked.clear()
        return call_sync.run(self.folder, self.extract, self.sheet, self.home, NOW)

    def change(self, name, answer):
        """The transcript was edited: a new time in the folder, and another answer."""
        self.folder.files[name] = [self.folder.files[name][0] + "\n", self.folder.files[name][1] + "+"]
        self.answers[name] = answer

    def app(self, *more):
        done = subprocess.run(["node", "--input-type=module", "-e", APP, json.dumps([*more, self.sheet.data])], cwd=ROOT, capture_output=True, text=True, timeout=120)
        self.assertEqual(done.returncode, 0, done.stderr)
        return json.loads(done.stdout)

    def test_from_transcripts_to_the_calendar_and_the_tasks(self):
        got = self.go()
        self.assertEqual((got["new"], got["failed"], got["unsaved"], got["why"]), (5, [], 0, ""))
        self.assertEqual(self.asked, [f.name for f in FILES])
        self.assertIn(READ[FILES[0].name]["call"]["schedules"][0]["text"], self.known["20261222_093000-c.txt"])  # told in the same round
        seen = self.app()
        self.assertEqual((seen["odd"], seen["held"]), ([], []))
        # Moved by the second call: one entry on the new day. "Next week or so" is not on the calendar.
        self.assertEqual(seen["plans"], [["1층 냉난방기 점검 방문", "2026-12-28 14:00", "plan"]])
        self.assertTrue(any(i["type"] == "next" and i["sure"] == "no" and not i["due"] for i in seen["items"]))
        self.assertTrue(any("견적서" in t for t in seen["left"]))
        self.assertEqual(seen["calls"], {"2026-12-21": "ok", "2026-12-22": "part"})  # the 22nd has one that nobody could sort
        for private in ("이사", "국밥", "캠핑", "감기", "그거"):
            self.assertNotIn(private, json.dumps(self.sheet.data, ensure_ascii=False))
        # Again, unattended: nobody is asked, nothing is written.
        rows = len(self.sheet.data)
        self.assertEqual((self.go()["saved"], self.asked, len(self.sheet.data)), (0, [], rows))
        self.assertEqual(self.app()["written"], seen["written"])

    def test_chat_and_call_about_one_matter_are_one_record(self):
        title = READ["20261221_101500-a.txt"]["call"]["schedules"][0]["text"]
        chat = ["gpt-20261221-x", "2026-12-21", "채팅에서 저장", "2026-12-21 12:00", json.dumps({"synthetic": True, "result": "part", "summary": "", "scope": {"chats": "ok"}, "excluded": {}, "items": [
            {"type": "next", "title": title, "topic": "시설", "text": "가상 점검", "state": "plan", "sure": "yes", "from": "가상 채팅", "ref": "c1", "due": "2026-12-24", "time": "14:00", "end": "15:00"}]}, ensure_ascii=False)]
        self.sheet.data.append(chat)
        self.go()
        seen = self.app()
        self.assertEqual(sum(i["title"] == title and i["day"] == "2026-12-21" for i in seen["items"]), 1)
        self.assertEqual([p[1] for p in seen["plans"]], ["2026-12-28 14:00"])
        # The call turns out to be personal: what the chat also said stays.
        self.change("20261221_101500-a.txt", {"class": "개인", "at": "2026-12-21T10:15:00+09:00"})
        self.go()
        self.assertEqual([(i["title"], i["type"]) for i in self.app()["items"] if i["day"] == "2026-12-21"], [(title, "next")])

    def test_reclassified_or_corrected_calls_are_withdrawn_and_can_come_back(self):
        name = "20261221_101500-a.txt"
        self.go()
        first = [list(r) for r in self.sheet.data]
        for n, kind in enumerate(("개인", "보류", "개인")):
            self.change(name, {"class": kind, "at": "2026-12-21T10:15:00+09:00"})
            self.assertEqual(self.go()["unsaved"], 0)
            self.assertEqual([i for i in self.app()["items"] if i["day"] == "2026-12-21"], [], kind)
            self.change(name, READ[name])
            self.go()
            back = [i for i in self.app()["items"] if i["day"] == "2026-12-21"]
            self.assertEqual(len(back), sum(len(json.loads(r[4])["items"]) for r in first if r[1] == "2026-12-21"))
            self.assertTrue(all(f"(다시 확인 {n + 1})" in i["title"] for i in back))
        # A corrected title replaces the old one, a date goes back and forth.
        other = json.loads(json.dumps(READ[name]))
        other["call"]["followups"][0]["text"] = "고친 가상 할 일"
        old = READ[name]["call"]["followups"][0]["text"]
        self.change(name, other)
        self.go()
        shown = [i["title"] for i in self.app()["items"]]
        self.assertIn("고친 가상 할 일", shown)
        self.assertFalse([t for t in shown if t.startswith(old)])

    def test_same_revision_history_is_followed_back(self):
        """A → B → A: the third row is a new one, so the app ends at A."""
        name = "20261221_101500-a.txt"
        other = json.loads(json.dumps(READ[name]))
        other["call"]["schedules"][0]["time"], other["call"]["schedules"][0]["end"] = "10:00", "11:00"
        self.folder.files = {name: self.folder.files[name]}
        for answer, start in ((READ[name], "14:00"), (other, "10:00"), (READ[name], "14:00")):
            self.change(name, answer)
            self.go()
            self.assertEqual(self.app()["plans"][0][1], f"2026-12-24 {start}")

    def test_what_a_person_corrected_is_not_withdrawn(self):
        self.go()
        title = READ["20261221_101500-a.txt"]["call"]["schedules"][0]["text"]
        self.sheet.data.append(["app-fix-0001", "2026-12-21", "정정", "2026-12-23 09:00", json.dumps({"synthetic": True, "item": {"key": f"next|{call_sync.from_calls.squeeze(title)}"}, "set": {"place": "2층"}})])
        self.change("20261221_101500-a.txt", {"class": "개인", "at": "2026-12-21T10:15:00+09:00"})
        self.go()
        self.assertEqual([i["place"] for i in self.app()["items"] if i["day"] == "2026-12-21"], ["2층"])

    def test_a_missing_file_withdraws_nothing(self):
        self.go()
        rows = len(self.sheet.data)
        self.folder.files.clear()
        self.assertEqual((self.go()["saved"], len(self.sheet.data)), (0, rows))

    def test_a_failed_reading_is_shown_and_tried_again(self):
        name = "20261221_101500-a.txt"
        for bad in (TimeoutError("상대 010"), {"class": "업무", "at": "시각 없음"}, {"class": "업무", "at": READ[name]["at"], "call": {"transcript": "전문"}}, {"class": "모름", "at": READ[name]["at"]}, "글", None):
            self.answers[name] = bad
            got = self.go()
            self.assertEqual(len(got["failed"]), 1, bad)
            self.assertNotRegex(json.dumps(got, ensure_ascii=False), "010|전문|101500")
        self.assertEqual(self.app()["calls"]["2026-12-21"], "part")
        self.answers[name] = READ[name]
        self.assertEqual((self.go()["new"], self.asked), (1, [name]))
        self.assertEqual(self.app()["plans"][0][1], "2026-12-28 14:00")

    def test_the_sheet_fails(self):
        self.sheet.before, self.sheet.after = [ConnectionError("x")], []
        self.assertEqual(self.go()["unsaved"], 0)
        rows = len(self.sheet.data)
        self.sheet.after = [TimeoutError("written, answer lost")]
        self.change("20261222_140000-d.txt", READ["20261222_161000-e.txt"])
        got = self.go()
        self.assertEqual((got["unsaved"], got["why"]), (0, ""))
        self.assertEqual(len({r[0] for r in self.sheet.data}), len(self.sheet.data))
        self.assertGreater(len(self.sheet.data), rows)

    def test_nothing_saved_is_said_and_saved_in_the_next_round(self):
        for error in (ConnectionError("x"), PermissionError("x")):
            self.sheet.before = [error] * 9
            got = self.go()
            self.assertTrue(got["unsaved"] and got["why"] and not got["saved"], got)
            self.assertEqual(self.sheet.data, [])
        self.sheet.before = []
        got = self.go()
        self.assertEqual((self.asked, got["unsaved"]), ([], 0))
        self.assertTrue(self.sheet.data)
        self.sheet.down = PermissionError("x")
        self.assertIn("PermissionError", self.go()["why"])

    def test_a_lost_last_answer_is_not_reported_as_unsaved(self):
        self.sheet.before, self.sheet.after = [], [TimeoutError()]
        self.sheet.before = []
        call_sync.TRIES, kept = 1, call_sync.TRIES
        self.addCleanup(setattr, call_sync, "TRIES", kept)
        got = self.go()
        self.assertEqual((got["unsaved"], got["why"], got["saved"]), (0, "", len(self.sheet.data)))

    def test_changed_on_the_way(self):
        add = self.sheet.append
        self.sheet.append = lambda rows: add([[*r[:4], r[4][:50]] for r in rows])
        self.assertTrue(self.go()["unsaved"])

    def test_real_transcripts_never_reach_the_reader(self):
        name = "20261221_101500-a.txt"
        self.folder.files[name][0] = "통화 시각: 2026-12-21 10:15"
        self.assertEqual(self.go()["failed"][0]["why"], "PermissionError")
        self.assertNotIn(name, self.asked)

    def test_same_words_with_another_company_and_a_date_against_the_words(self):
        one = json.loads(json.dumps(READ["20261221_101500-a.txt"]))
        one["call"] = {"company": "가온설비", "followups": [{"text": "입고일 확인", "state": "open"}],
                       "schedules": [{"text": "가상 회의", "state": "plan", "due": {"status": "confirmed", "date": "2026-12-25", "said": "내일"}}]}
        two = {**json.loads(json.dumps(one)), "at": "2026-12-21T18:30:00+09:00"}
        two["call"] = {"company": "다온문구", "followups": [{"text": "입고일 확인", "state": "open"}]}
        self.answers["20261221_101500-a.txt"], self.answers["20261221_183000-b.txt"] = one, two
        self.go()
        seen = self.app()
        self.assertEqual({"입고일 확인", "입고일 확인 (다온문구)"} - set(seen["left"]), set())
        self.assertNotIn("가상 회의", [p[0] for p in seen["plans"]])  # "tomorrow" was the 22nd


if __name__ == "__main__":
    unittest.main()
