"""A work call turns out to be personal: what we wrote about it leaves the sheet, and nothing else does. Made-up data and a stand-in for Google only."""
import json
import subprocess
import unittest

import test_call_sync as base

ROOT, READ, CALL = base.ROOT, base.READ, "20261221_101500-a.txt"
AT = "2026-12-21T10:15:00+09:00"
# The installed app over the sheet as it is, with the shared schedule as the last round left it.
APP = base.APP.split("for (const rows")[0].replace('"기록": [Object.values(S.PLAN_COLUMNS)]', '"기록": [Object.values(S.PLAN_COLUMNS), ...JSON.parse(process.argv[2])]') + """
w.tabs["기록"].push(...JSON.parse(process.argv[1])); w.as(OWNER).sync(); w.as(OWNER).sync();
const all = JSON.parse(w.as(OWNER).recordRead("")), { days, odd } = R.replayDays(all.ops, all.real);
console.log(JSON.stringify({ odd, items: [...days.values()].flatMap(R.itemsOf), calls: Object.fromEntries([...days].map(([d, x]) => [d, x.calls])), shared: shared.tabs["기록"],
  plans: [...S.replay(S.opsOf(shared.tabs["기록"])).events.values()].map(e => [e.title, e.start, e.state]) }));"""


class Sheet(base.Sheet):
    """Rows can be rewritten here. hurt / lost: errors before and after the next rewritings."""
    def __init__(self):
        super().__init__()
        self.plan, self.hurt, self.lost, self.wrote = [], [], [], 0

    def shared(self):
        return [list(r) for r in self.plan]

    def replace(self, changes):
        if self.hurt:
            raise self.hurt.pop()
        if any(self.data[n] != old for n, old, _ in changes):
            raise RuntimeError("changed meanwhile")
        for n, _, new in changes:
            self.data[n] = list(new)
        self.wrote += len(changes)
        if self.lost:
            raise self.lost.pop()


class Forget(base.CallSync):
    def setUp(self):
        super().setUp()
        self.sheet = Sheet()

    def follow(self):
        """The app's own ten-minute round."""
        done = subprocess.run(["node", "--input-type=module", "-e", APP, json.dumps(self.sheet.data), json.dumps(self.sheet.plan[1:])], cwd=ROOT, capture_output=True, text=True, timeout=120)
        self.assertEqual(done.returncode, 0, done.stderr)
        seen = json.loads(done.stdout)
        self.sheet.plan = seen["shared"]
        self.assertEqual(seen["odd"], [])  # nothing for the person to look at because of us
        return seen

    def hide(self, kind="개인"):
        self.change(CALL, {"class": kind, "at": AT})
        return self.go()["forget"]

    def words(self, name=CALL):
        call = READ[name]["call"]
        return [call["summary"]["text"] if isinstance(call["summary"], dict) else call["summary"], *(i["text"] for k in ("decisions", "requests", "followups") for i in call.get(k, []))]

    def left(self, words):
        text = json.dumps(self.sheet.data, ensure_ascii=False)
        return [w for w in words if w in text]

    def only(self, *names):
        self.folder.files = {n: self.folder.files[n] for n in names}

    # The rounds of test_call_sync are run again by inheritance, now with a sheet whose rows can be rewritten.
    def test_reclassified_or_corrected_calls_are_withdrawn_and_can_come_back(self):
        self.only(CALL)
        for kind in ("개인", "보류", "개인"):
            self.change(CALL, READ[CALL])
            self.go()
            seen = self.follow()
            self.assertEqual([p[2] for p in seen["plans"]], ["plan"], kind)
            self.assertTrue(self.left(self.words()))
            self.assertFalse([i for i in seen["items"] if "다시 확인" in i["title"]])  # no trace is left that it has to avoid
            got = self.hide(kind)
            self.assertEqual((got["left"], got["kept"], got["waiting"], got["why"]), (0, 0, 1, ""))
            self.assertEqual(self.left(self.words()), [])
            seen = self.follow()  # the title that stayed cancels the schedule
            self.assertEqual(([i for i in seen["items"]], [p[2] for p in seen["plans"]]), ([], ["off"]))
            got = self.go()["forget"]
            self.assertEqual((got["waiting"], got["left"], got["shared"]), (0, 0, 1))
            self.assertEqual(self.left([READ[CALL]["call"]["schedules"][0]["text"], READ[CALL]["call"]["company"]]), [])
            seen = self.follow()
            self.assertEqual(([i for i in seen["items"]], [p[2] for p in seen["plans"]]), ([], ["off"]))
            if kind == "개인":
                self.assertEqual(seen["calls"]["2026-12-21"], "none")
            wrote, rows = self.sheet.wrote, len(self.sheet.data)
            self.assertEqual(self.go()["forget"]["cleared"], 0)
            self.assertEqual((self.sheet.wrote, len(self.sheet.data)), (wrote, rows))

    def test_the_title_waits_as_long_as_the_app_does_not_run(self):
        self.only(CALL)
        self.go(), self.follow(), self.hide()
        for _ in range(2):  # the app did not run in between: the schedule is still on the calendar
            self.assertEqual(self.go()["forget"]["waiting"], 1)
        self.assertEqual([p[2] for p in self.follow()["plans"]], ["off"])
        self.assertEqual(self.go()["forget"]["waiting"], 0)
        self.assertEqual({json.loads(r[4])["result"] for r in self.sheet.data}, {"none"})  # not "partly collected"

    def test_the_shared_schedule_still_has_the_title(self):
        """Known limit: that sheet belongs to the installed app and is not written here."""
        self.only(CALL)
        self.go(), self.follow(), self.hide(), self.follow(), self.go()
        title = READ[CALL]["call"]["schedules"][0]["text"]
        self.assertEqual(self.left([title]), [])
        self.assertIn(title, json.dumps(self.follow()["shared"], ensure_ascii=False))

    def test_other_calls_and_other_sources_stay(self):
        self.go()
        chat = ["gpt-20261221-x", "2026-12-21", "채팅에서 저장", "2026-12-21 12:00", json.dumps({"synthetic": True, "result": "part", "summary": "", "scope": {"chats": "ok"}, "excluded": {}, "items": [
            {"type": "todo", "title": self.words()[-1][:100], "topic": "시설", "text": "채팅이 말한 것", "state": "plan", "sure": "yes", "from": "가상 채팅", "ref": "c1", "due": ""}]}, ensure_ascii=False)]
        hand = ["my-note-0001", "2026-12-21", "정정", "2026-12-21 12:00", "직접 적은 글"]
        self.sheet.data += [chat, hand]
        others = [i for r in self.sheet.data if r[0].startswith("call-2026-12-22") for i in json.loads(r[4])["items"]]
        self.hide()
        self.assertIn(chat, self.sheet.data)
        self.assertIn(hand, self.sheet.data)
        self.assertEqual([i for r in self.sheet.data if r[0].startswith("call-2026-12-22") for i in json.loads(r[4])["items"]], others)
        self.assertNotIn(READ[CALL]["call"]["company"], json.dumps([r for r in self.sheet.data if r[0].startswith("call-2026-12-21")], ensure_ascii=False))

    def test_one_of_two_calls_of_a_day(self):
        two = {**json.loads(json.dumps(READ[CALL])), "at": "2026-12-21T18:30:00+09:00"}
        two["call"] = {"company": "다온문구", "summary": {"text": "다른 통화의 요약"}, "followups": [{"text": "남아야 할 일", "state": "open"}]}
        self.answers["20261221_183000-b.txt"] = two
        self.only(CALL, "20261221_183000-b.txt")
        self.go(), self.follow(), self.hide(), self.follow(), self.go()
        seen = self.follow()
        self.assertEqual(self.left([*self.words(), READ[CALL]["call"]["company"]]), [])
        self.assertIn("남아야 할 일", [i["title"] for i in seen["items"]])

    def test_what_a_person_changed_is_kept_and_counted(self):
        title = READ[CALL]["call"]["schedules"][0]["text"]
        self.only(CALL)
        self.go()
        fix = ["app-fix-0001", "2026-12-21", "정정", "2026-12-23 09:00", json.dumps({"synthetic": True, "item": {"key": f"next|{base.call_sync.from_calls.squeeze(title)}"}, "set": {"place": "2층"}})]
        self.sheet.data.append(fix)
        got = self.hide()
        self.assertEqual((got["kept"], self.left(self.words())), (1, []))
        self.assertIn(fix, self.sheet.data)
        self.assertEqual([i["place"] for i in self.follow()["items"]], ["2층"])

    def test_a_row_that_is_not_surely_ours_is_not_written(self):
        self.only(CALL)
        self.go()
        good = list(self.sheet.data[0])
        body = json.loads(good[4])
        body["items"][0]["text"] += " 직접 보탠 말"
        old = json.loads(good[4])
        del old["excluded"]["seal"]  # written before there were seals
        for text in (json.dumps(body, ensure_ascii=False), json.dumps(old, ensure_ascii=False), good[4] + " ", good[4][:-1]):
            self.sheet.data = [[*good[:4], text]]
            self.change(CALL, READ[CALL])
            got = self.hide()
            self.assertGreaterEqual(got["kept"], 1)
            self.assertEqual(self.sheet.data[0], [*good[:4], text])
        self.sheet.data = [["call-2026-12-21-copied000000", *good[1:]]]  # our text under another name
        self.assertEqual((self.hide()["kept"], self.sheet.data[0][4]), (1, good[4]))

    def test_failures_and_a_lost_answer(self):
        self.only(CALL)
        self.go(), self.follow()
        self.sheet.hurt = [ConnectionError("상대 010")] * 9
        got = self.hide()
        self.assertTrue(got["left"] and not got["cleared"])
        self.assertNotIn("010", json.dumps(got, ensure_ascii=False))
        self.assertTrue(self.left(self.words()))
        self.assertEqual(self.follow()["items"], [])  # hidden at least
        self.sheet.hurt, self.sheet.lost = [], [TimeoutError()]
        got = self.go()["forget"]  # the next round, nobody is asked
        self.assertEqual((self.asked, got["left"], got["why"], self.left(self.words())), ([], 0, "", []))
        self.assertTrue(got["cleared"])

    def test_refused_or_silently_not_written(self):
        self.only(CALL)
        self.go(), self.follow()
        self.sheet.hurt = [PermissionError()]
        self.assertIn("PermissionError", self.hide()["why"])
        self.sheet.replace = lambda changes: None
        got = self.go()["forget"]
        self.assertTrue(got["left"] and got["why"] and not got["cleared"], got)

    def test_a_row_that_moved_meanwhile_is_not_overwritten(self):
        self.only(CALL)
        self.go(), self.follow()
        mine, real = ["my-note-0001", "2026-12-20", "정정", "2026-12-21 12:00", "직접 적은 글"], self.sheet.replace

        def moved(changes):
            self.sheet.replace = real
            self.sheet.data.insert(0, mine)
            real(changes)
        self.sheet.replace = moved
        self.assertEqual((self.hide()["left"], self.sheet.data[0], self.left(self.words())), (0, mine, []))

    def test_without_the_shared_schedule_only_the_title_waits(self):
        self.only(CALL)
        self.go(), self.follow()
        self.sheet.shared = lambda: None
        self.hide(), self.follow()
        self.assertEqual((self.go()["forget"]["waiting"], self.left(self.words())), (1, []))
        self.assertTrue(self.left([READ[CALL]["call"]["schedules"][0]["text"]]))
        del self.sheet.shared
        self.assertEqual(self.go()["forget"]["waiting"], 0)

    def test_nothing_is_rewritten_before_the_withdrawal_is_saved(self):
        self.only(CALL)
        self.go(), self.follow()
        self.sheet.before = [ConnectionError()] * 9
        self.assertEqual((self.hide()["why"], self.sheet.wrote), ("저장이 끝난 뒤에 함", 0))
        self.sheet.before = []
        self.assertEqual((self.go()["forget"]["left"], self.left(self.words())), (0, []))


if __name__ == "__main__":
    unittest.main()
