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
import data from "./docs/workspace/demo.js";
import journal from "./docs/workspace/journal.js";
import { dayText, join, open, place, upcoming, when } from "./docs/workspace/model.js";
const refused = d => { try { open(d); return false; } catch { return true; } };
const more = (area, change) => open({ ...data, [area]: [{ ...data[area][0], ...change }] })[area].length;
const both = join(data, journal), next = upcoming(both);
const realJournal = (() => { try { join(data, { ...journal, synthetic: false }); return false; } catch { return true; } })();
console.log(JSON.stringify({ journal, both, next, realJournal, days: [dayText("2026-03-10", "10:00"), dayText(null, null), when("2026-03-10")],
  data, shown: open(data),
  real: refused({ ...data, synthetic: false }), unmarked: refused({ ...data, synthetic: undefined }),
  mine: more("work", { share: "private" }), unshared: more("work", { share: undefined }),
  unapproved: more("lab", { approved: undefined }), half: more("lab", { approved: { by: "p1" } }), kept: more("lab", {}),
  places: ["", "#home", "#lab", "#nothing", "#constructor"].map(place) }));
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
        self.assertTrue(got["real"] and got["unmarked"])
        self.assertEqual([got[k] for k in ("mine", "unshared", "unapproved", "half", "kept")], [0, 0, 0, 0, 1])
        self.assertEqual(got["places"], ["home", "home", "lab", "home", "home"])
        times = [a["at"] for a in got["shown"]["work"][0]["actions"]]
        self.assertEqual(times, sorted(times, reverse=True))

    def test_nothing_hidden_is_in_the_public_file(self):
        """Hiding on the screen protects nothing, so the file itself may hold only what is shown."""
        data = self.got["data"]
        self.assertIs(data["synthetic"], True)
        people = {p["id"] for p in data["people"]}
        self.assertTrue(all(re.fullmatch(r"팀원 [A-Z]", p["name"]) for p in data["people"]))
        for area, shown in self.got["shown"].items():
            self.assertEqual(len(shown), len(data[area]), area)
            for r in data[area]:
                self.assertIn(r["owner"], people)
                for a in r.get("actions", []):
                    self.assertIn(a["by"], people)
                    self.assertRegex(a["at"], r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$")

    def test_journal_records_join_the_same_screens(self):
        """#169: made by prototypes/work-journal from a made-up conversation."""
        got = self.got
        self.assertTrue(got["realJournal"])
        self.assertIs(got["journal"]["synthetic"], True)
        self.assertEqual(len(got["both"]["work"]), len(got["data"]["work"]) + len(got["journal"]["work"]))
        self.assertEqual([(r["title"], r["due"]["date"]) for r in got["next"]], [("급수펌프 점검", "2026-03-09"), ("비품 재고 알림 프로그램", None)])
        self.assertEqual(got["days"], ["2026. 3. 10. 10:00", "날짜 미확정", "2026. 3. 10."])
        self.assertTrue(all(re.fullmatch(r"팀원 [A-Z]|본인|미상|조치자 미상", p["name"]) for p in got["journal"]["people"]))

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
            self.assertNotRegex(code, r"localStorage|sessionStorage|indexedDB|document\.cookie|sendBeacon|WebSocket|innerHTML", path)
            self.assertNotRegex(code.replace("http://www.w3.org/2000/svg", ""), r"https?://|\.\./", path)
            if path.name != "sw.js":
                self.assertNotRegex(code, r"fetch\(|XMLHttpRequest", path)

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
        self.assertLessEqual({p.name for p in APP.glob("*.js")} - {"sw.js"} | {"base.css", "style.css"}, set(listed))

    def test_browser(self):
        if subprocess.run(["node", "-e", "require('playwright')"], cwd=ROOT, capture_output=True).returncode:
            self.skipTest("Playwright가 없습니다")
        done = subprocess.run(["node", "tests/workspace.browser.cjs"], cwd=ROOT, capture_output=True, text=True, timeout=240)
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)


if __name__ == "__main__":
    unittest.main()
