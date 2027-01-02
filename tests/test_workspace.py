import json
import pathlib
import re
import subprocess
import sys
import unittest

ROOT = pathlib.Path(__file__).parents[1]
APP = ROOT / "docs" / "workspace"
sys.path.insert(0, str(ROOT / "scripts"))
import dashboard_version  # noqa: E402

RULES = """
import data, { incoming } from "./docs/workspace/demo.js";
import journal from "./docs/workspace/journal.js";
import { add, count, day, days, open, pick, place, take, upcoming, weeks } from "./docs/workspace/model.js";
const refused = d => { try { open(d); return false; } catch { return true; } };
const more = (area, change) => open({ ...data, [area]: [{ ...data[area][0], ...change }] })[area].length;
const find = (d, id) => open(d).cases.find(c => c.id === id);
const flat = d => [...days(open(d).cases)].flatMap(([on, list]) => list.map(e => [on, e.case.id, (e.action ?? e.plan).text, e.mark]));
const before = JSON.stringify(data);
let after = data;
const results = incoming.map(r => { const done = add(after, r); after = done.data; return done.result; });
const again = incoming.map(r => add(after, r).result);
const tap = { title: "공용 세면대  수도꼭지 고장!", by: "p2", share: "team" };
const put = r => add(data, { id: "t1", at: "2026-12-26T03:00:00Z", by: "p2", share: "team", ...r });
const seen = r => JSON.stringify(open(put(r).data));
const priv = put({ ...tap, text: "비공개 메모", stage: "done", share: undefined });
const hidden = structuredClone(data);
hidden.cases[1].share = "private";
hidden.cases[0].actions[0].evidence[0].share = "private";
const big = { ...data, cases: Array.from({ length: 3000 }, (_, i) => ({ ...data.cases[0], id: `x${i}` })) };
const start = process.cpuUsage();
days(open(big).cases);
const slow = process.cpuUsage(start).user / 1000; // not the time spent waiting for other programs (#325)
const joined = take(data, journal), both = open(joined.data);
const realJournal = (() => { try { take(data, { ...journal, synthetic: false }); return false; } catch { return true; } })();
const secret = take(data, { ...journal, work: [{ ...journal.work[0], share: "private" }], projects: [{ ...journal.projects[0], share: "private" }] });
console.log(JSON.stringify({ slow, journal, both, realJournal, joined: joined.results, secret: JSON.stringify(open(secret.data)),
  twice: take(joined.data, journal).results, next: upcoming(both.cases).map(e => [e.case.title, e.plan.date]), data, incoming, shown: open(data),
  real: refused({ ...data, synthetic: false }), unmarked: refused({ ...data, synthetic: undefined }), old: refused({ ...data, schema: 1 }),
  mine: more("cases", { share: "private" }), unshared: more("cases", { share: undefined }), request: more("requests", { share: "private" }),
  unapproved: more("lab", { approved: undefined }), half: more("lab", { approved: { by: "p1" } }), kept: more("lab", {}),
  hidden: { text: JSON.stringify(open(hidden)), request: open(hidden).requests.find(r => r.id === "r1").cases.map(c => c.id) },
  places: ["", "#home", "#nothing", "#constructor", "#lab", "#work", "#work/2026-12", "#work/2026-12-21", "#work/2026-02-30", "#work/2026-13",
    "#work/cases", "#work/cases/w1", "#work/requests", "#projects/j1", "#systems", "#status", "#manage", "#records", "#records/2026-12-21", "#records/x"].map(place),
  results, again, untouched: before === JSON.stringify(data), flat: flat(data), flatAfter: flat(after),
  tap: find(after, "w1"), form: find(after, "w4"), chairs: find(data, "w3"),
  append: put({ ...tap, text: "진행", stage: "done" }).case,
  late: find(put({ ...tap, at: "2026-12-20", text: "그 전날 들음", stage: "found" }).data, "w1").stage,
  retold: put({ ...tap, at: "2026-12-22T09:00:00Z", text: "패킹을 교체했으나, 물이 계속 떨어짐" }).result,
  closedTitle: put({ title: "월간 일정표 배포", text: "또 배포" }).result,
  unknown: [put({ case: "nope", text: "x" }).result, put({ op: "fix", target: "nope", set: {} }).result, put({ title: " ", text: "x" }).result,
    put({ title: "새 일", origin: "request", text: "x" }).result, put({ title: "새 일", at: undefined, text: "x" }).result],
  secretFix: put({ op: "fix", target: "w1-1", share: undefined, set: { text: "비밀" } }).result,
  priv: [priv.result, JSON.stringify(open(priv.data)).includes("비공개 메모"), find(priv.data, "w1").stage],
  privateCase: seen({ title: "혼자 볼 일", text: "비공개 새 일", share: undefined }).includes("비공개 새 일"),
  dropped: find(put({ op: "drop", target: "w1-4" }).data, "w1"),
  reopened: find(put({ case: "w5", text: "다시 발견", stage: "found" }).data, "w5").stage,
  seoul: [day("2026-12-20T15:00:00Z"), day("2026-12-20T14:59:59Z"), day("2026-12-20")],
  same: count(days(open(data).cases).get("2026-12-21")),
  who: [...days(pick(open(data).cases, { who: "p2" }), "p2").values()].flat().every(e => (e.action?.byId ?? e.case.ownerId) === "p2"),
  weeks: ["2026-02", "2026-12", "2028-02"].map(weeks) }));
"""


LINKS = """
import { SYSTEMS, check, find } from "./docs/workspace/systems.js";
const [system] = SYSTEMS, [ledger, board, sheet] = system.links, id = "SYNTHETIC".repeat(4);
const B = "https://claude.ai/artifact/SYNTHETIC123", S = `https://docs.google.com/spreadsheets/d/${id}/edit?usp=sharing#gid=0`;
const D = "https://docs.google.com", A = "https://script.google.com/macros/s/SYNTHETIC/exec";
console.log(JSON.stringify({
  page: [A, `${A}?v=ledger`, `${A}?r=1#x`, A.replace("/macros", "/a/macros/example.com"), A.replace("/macros", "/macros/u/1")].map(u => check(ledger, u)),
  good: [[board, B], [board, ` ${B} `], [board, "https://claude.ai/public/artifacts/SYNTHETIC123"], [board, "https://claude.ai/code/artifact/SYNTHETIC123"],
    [sheet, S], [sheet, `${D}/spreadsheets/d/${id}`], [sheet, `${D}/spreadsheets/u/1/d/${id}/edit`], [sheet, `${D}/a/example.com/spreadsheets/d/${id}/edit`]].map(([l, u]) => Boolean(check(l, u))),
  bad: [[board, S], [sheet, B], [ledger, B], [ledger, A.replace("exec", "dev")], [ledger, A.replace("script.", "script.google.com.")], [board, "http://claude.ai/artifact/SYNTHETIC123"], [board, "https://claude.ai.example.com/artifact/SYNTHETIC123"],
    [board, "https://claude.ai@example.com/artifact/SYNTHETIC123"], [board, "https://user:x@claude.ai/artifact/SYNTHETIC123"], [board, "https://claude.ai:8443/artifact/SYNTHETIC123"],
    [board, "https://claude.ai/logout"], [board, "javascript:alert(1)//claude.ai/artifact/SYNTHETIC123"], [board, ""], [board, null], [board, {}],
    [sheet, `${D}/document/d/${id}/edit`], [sheet, `${D}/spreadsheets/d/${id}/export`], [sheet, `${D}/spreadsheets/d/${id}/copy`], [sheet, `${D}/spreadsheets/d/${id}/../../../forms`]].map(([l, u]) => check(l, u)),
  both: Object.keys(find(system, `시트: ${S}\\n대시보드(${B}).`)), joined: Object.keys(find(system, S + B)),
  unsure: Object.keys(find(system, `${B} ${B}4 ${S}`)),
}));
"""


class Workspace(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        done = subprocess.run(["node", "--input-type=module", "-e", RULES], cwd=ROOT, capture_output=True, text=True)
        if done.returncode:
            raise AssertionError(done.stderr)
        cls.got = json.loads(done.stdout)

    def test_hides_what_was_not_shared_and_refuses_real_records(self):
        got = self.got
        self.assertTrue(got["real"] and got["unmarked"] and got["old"])
        self.assertEqual([got[k] for k in ("mine", "unshared", "request", "unapproved", "half", "kept")], [0, 0, 0, 0, 0, 1])
        self.assertEqual(got["hidden"]["request"], ["w3"])
        for secret in ("회의실 전등 교체", "물방울이 맺혀"):
            self.assertNotIn(secret, got["hidden"]["text"])

    def test_places(self):
        calendar = {"area": "work", "view": "calendar"}
        self.assertEqual(self.got["places"], [
            *[{"area": "home"}] * 4, {"area": "lab"}, {**calendar, "month": None, "day": None},
            {**calendar, "month": "2026-12", "day": None}, {**calendar, "month": "2026-12", "day": "2026-12-21"},
            {**calendar, "month": "2026-02", "day": None}, {**calendar, "month": None, "day": None},
            {"area": "work", "view": "cases"}, {"area": "work", "view": "case", "id": "w1"},
            {"area": "work", "view": "requests"}, {"area": "projects", "view": "case", "id": "j1"},
            {"area": "status"}, {"area": "status"}, {"area": "manage"},
            {"area": "records", "day": ""}, {"area": "records", "day": "2026-12-21"}, {"area": "records", "day": ""}])

    def test_calendar(self):
        got = self.got
        self.assertEqual(got["seoul"], ["2026-12-21", "2026-12-20", "2026-12-20"])
        self.assertEqual([sum(d is not None for w in m for d in w) for m in got["weeks"]], [28, 31, 29])
        self.assertTrue(all(len(w) == 7 for m in got["weeks"] for w in m))
        self.assertEqual(got["weeks"][1][0], [None, None, "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05"])
        self.assertEqual(got["same"], {"found": 1, "doing": 1})  # one case, two records
        self.assertTrue(got["who"])

    def test_years_of_records_open_quickly(self):
        self.assertLess(self.got["slow"], 1000)  # 12,000 records took 3.7 s when every day() made a formatter

    def test_every_view_reads_the_same_cases(self):
        """Each record is on the calendar once, and a request's cases are the cases of the list."""
        self.assertEqual(len(self.got["flat"]), sum(len(c["actions"]) + sum(bool(p["date"]) for p in c["plans"])
                                                    for c in self.got["shown"]["cases"]))
        cases = {c["id"]: c for c in self.got["shown"]["cases"]}
        linked = [c["id"] for r in self.got["shown"]["requests"] for c in r["cases"]]
        self.assertEqual(sorted(linked), sorted(i for i, c in cases.items() if c["origin"] == "request"))
        self.assertEqual(len(linked), len(set(linked)))
        self.assertEqual({r["id"]: r["state"][0] for r in self.got["shown"]["requests"]}, {"r1": "진행 중", "r2": "접수"})
        self.assertEqual((self.got["chairs"]["owner"], self.got["chairs"]["stage"]), ("팀원 B", "hold"))

    def test_incoming_records_join_their_case_once(self):
        got = self.got
        self.assertEqual(got["results"], ["updated", "fixed", "duplicate", "ask", "created"])
        self.assertEqual(got["again"], ["duplicate", "duplicate", "duplicate", "ask", "duplicate"])
        self.assertTrue(got["untouched"])
        self.assertEqual(got["tap"]["plans"][0]["date"], "2026-12-30")
        self.assertIn(["2026-12-30", "w1", "업체 방문 수리", "plan"], got["flatAfter"])
        self.assertNotIn(["2026-12-29", "w1", "업체 방문 수리", "plan"], got["flatAfter"])
        self.assertEqual((got["form"]["stage"], got["form"]["plans"]), ("verify", []))
        corrected = got["form"]["actions"][1]
        self.assertIn("7개", corrected["text"])
        self.assertIn("8개", corrected["history"][0]["text"])

    def test_unclear_records_change_nothing(self):
        got = self.got
        self.assertEqual((got["append"], got["late"], got["retold"], got["closedTitle"]), ("w1", "doing", "duplicate", "ask"))
        self.assertEqual(set(got["unknown"]), {"ask"})
        self.assertEqual((got["reopened"], got["dropped"]["stage"], got["dropped"]["plans"]), ("found", "acted", []))

    def test_incoming_records_are_private_unless_shared(self):
        self.assertEqual(self.got["priv"], ["updated", False, "doing"])
        self.assertIs(self.got["privateCase"], False)
        self.assertEqual(self.got["secretFix"], "ask")

    def test_nothing_hidden_is_in_the_public_file(self):
        """Hiding on the screen protects nothing, so the file itself may hold only what is shown."""
        data = self.got["data"]
        self.assertIs(data["synthetic"], True)
        people = {p["id"] for p in data["people"]}
        self.assertTrue(all(re.fullmatch(r"팀원 [A-Z]", p["name"]) for p in data["people"]))
        for area in ("cases", "requests", "lab", "library"):
            self.assertEqual(len(self.got["shown"][area]), len(data[area]), area)
        self.assertTrue(all(r["from"].startswith("가상 부서") for r in data["requests"]))
        ids = [a["id"] for c in data["cases"] for a in c["actions"]]
        self.assertEqual(len(ids), len(set(ids)))
        for c in data["cases"]:
            self.assertIn(c["owner"], people)
            self.assertEqual(c["origin"] == "request", bool(c["request"]))
            for v in c.get("vendors", []):
                self.assertIn("지어낸 업체", v["name"])
                self.assertTrue(v["phone"].startswith("000-"))
            for a in c["actions"]:
                self.assertIn(a["by"], people)
                self.assertNotIn("share", a)
                self.assertTrue(all(e["share"] == "team" for e in a.get("evidence", [])))
                self.assertRegex(a["at"], r"^\d{4}-\d\d-\d\d(T\d\d:\d\d:\d\dZ)?$")

    def test_journal_records_join_the_same_cases(self):
        """#169: made by prototypes/work-journal from a made-up conversation."""
        got = self.got
        self.assertTrue(got["realJournal"])
        self.assertIs(got["journal"]["synthetic"], True)
        self.assertTrue(all(re.fullmatch(r"팀원 [A-Z]|본인|미상|조치자 미상", p["name"]) for p in got["journal"]["people"]))
        self.assertEqual(got["joined"], ["created", "created", "created", "updated"])
        self.assertEqual(set(got["twice"]), {"duplicate"})
        cases = {c["title"]: c for c in got["both"]["cases"]}
        self.assertEqual(len(cases), len(got["both"]["cases"]))
        program, pump = cases["비품 재고 알림 프로그램"], cases["급수펌프 점검"]
        self.assertEqual((program["id"], program["stage"], len(program["actions"]), program["check"]), ("j1", "doing", 3, ["예정일 미확정"]))
        self.assertEqual((pump["stage"], pump["owner"], pump["check"], pump["plans"][0]["date"]), ("plan", "팀원 B", ["예정일 상충"], "2026-03-09"))
        self.assertEqual(cases["3층 회의실 냉방기 소음"]["owner"], "확인되지 않음")
        self.assertIn(["비품 재고 알림 프로그램", None], got["next"])
        self.assertEqual(got["next"][0], ["급수펌프 점검", "2026-03-09"])
        for text in ("냉방기", "엑셀"):
            self.assertNotIn(text, got["secret"])

    def test_version_follows_the_contents(self):
        versions = dashboard_version.current(APP)
        self.assertEqual({v.split("-")[1] for v in versions}, {dashboard_version.digest(APP)}, "docs/workspace.md의 명령을 실행하세요")
        self.assertEqual(len(versions), 1)

    def test_sends_and_keeps_nothing_and_reads_no_other_app(self):
        page = (APP / "index.html").read_text()
        self.assertIn("connect-src 'none'", page)
        self.assertFalse(re.findall(r'(?:src|href)="(?:/|http|\.\.)', page))
        for path in APP.glob("*.js"):
            code = path.read_text()
            if path.name == "systems.js":  # keeps the two addresses in this browser (#264)
                code = code.replace("localStorage", "")
            if path.name == "ledgerview.js":  # only how often in a row the ledger did not show (#360)
                self.assertEqual(set(re.findall(r'"ab-workspace[^"]*"', code)), {'"ab-workspace.frame"'})
                code = code.replace("localStorage", "")
            self.assertNotRegex(code, r"tel:|localStorage|sessionStorage|indexedDB|document\.cookie|sendBeacon|WebSocket|innerHTML", path)
            self.assertNotRegex(code.replace("http://www.w3.org/2000/svg", ""), r"https?://|\.\./", path)
            if path.name != "sw.js":
                self.assertNotRegex(code, r"fetch\(|XMLHttpRequest", path)

    def test_links_lead_only_to_their_own_service(self):
        """#264, with made-up addresses."""
        done = subprocess.run(["node", "--input-type=module", "-e", LINKS], cwd=ROOT, capture_output=True, text=True)
        self.assertEqual(done.returncode, 0, done.stderr)
        got = json.loads(done.stdout)
        ledger = "https://script.google.com/macros/s/SYNTHETIC/exec?v=ledger"  # always the ledger, never one request (#271)
        self.assertEqual(got["page"], [ledger] * 3 + [ledger.replace("/macros", "/a/macros/example.com"), ledger.replace("/macros", "/macros/u/1")])
        self.assertEqual(got["good"], [True] * len(got["good"]))
        self.assertEqual(got["bad"], [None] * len(got["bad"]))
        self.assertEqual(got["both"], ["dashboard", "sheet"])
        self.assertEqual(got["joined"], ["dashboard", "sheet"])
        self.assertEqual(got["unsure"], ["sheet"])

    def test_no_real_address_is_published(self):
        for path in APP.rglob("*"):
            if path.is_file():
                self.assertNotRegex(path.read_bytes().decode("utf-8", "ignore"), r"spreadsheets/d/[\w-]{20,}|claude\.ai/[\w/-]*artifacts?/[\w-]{8,}", path)

    def test_an_app_of_its_own(self):
        manifest = json.loads((APP / "manifest.webmanifest").read_text())
        self.assertEqual((manifest["name"], manifest["start_url"], manifest["scope"], manifest["display"]),
                         ("AB WORKSPACE", "./", "./", "standalone"))
        self.assertNotIn("id", manifest)  # a relative id would be resolved against the site's root
        names = [re.search(r'PREFIX = "([^"]+)"|CACHE = "([^"]+)"', p.read_text()) for p in (ROOT / "docs").glob("*/sw.js")]
        prefixes = [n[1] or n[2] for n in names]
        self.assertGreaterEqual(len(prefixes), 4)
        for a in prefixes:
            self.assertEqual([b for b in prefixes if b.startswith(a)], [a])
        listed = re.findall(r'"([\w./-]+\.\w+)"', (APP / "sw.js").read_text())
        for name in listed + [i["src"] for i in manifest["icons"]]:
            self.assertTrue((APP / name).is_file(), name)
        fixtures = {"demo.js", "journal.js", "recorddemo.js"}
        self.assertTrue(fixtures.isdisjoint(listed))
        self.assertLessEqual({p.name for p in APP.glob("*.js")} - fixtures - {"sw.js"} | {"base.css", "style.css"}, set(listed))

    def test_browser(self):
        if subprocess.run(["node", "-e", "require('playwright')"], cwd=ROOT, capture_output=True).returncode:
            self.skipTest("Playwright가 없습니다")
        done = subprocess.run(["node", "tests/workspace.browser.cjs"], cwd=ROOT, capture_output=True, text=True, timeout=240)
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)


if __name__ == "__main__":
    unittest.main()
