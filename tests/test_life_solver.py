import json
import pathlib
import re
import subprocess
import sys
import unittest

ROOT = pathlib.Path(__file__).parents[1]
APP = ROOT / "docs" / "life-solver"
sys.path.insert(0, str(ROOT / "scripts"))
import dashboard_version  # noqa: E402


class LifeSolver(unittest.TestCase):
    def test_rules(self):
        done = subprocess.run(["node", "--test", "tests/life_solver.test.mjs", "tests/life_transfer.test.mjs"], cwd=ROOT, capture_output=True, text=True)
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)

    def test_version_follows_the_contents(self):
        self.assertEqual({v.split("-")[1] for v in dashboard_version.current(APP)}, {dashboard_version.digest(APP)},
                         "docs/life-solver.md의 명령을 실행하세요")
        self.assertEqual(len(dashboard_version.current(APP)), 1)

    def test_sends_nothing_and_stores_only_through_the_vault(self):
        page = (APP / "index.html").read_text()
        self.assertIn("connect-src 'none'", page)
        self.assertFalse(re.findall(r'(?:src|href)="(?:/|http|\.\.)', page))
        for path in APP.glob("*.js"):
            code = path.read_text()
            self.assertNotRegex(code, r"localStorage|sessionStorage|document\.cookie|sendBeacon|WebSocket|innerHTML|XMLHttpRequest|tel:|SpeechRecognition", path)
            if path.name != "sw.js":
                self.assertNotRegex(code, r"\bfetch\(|caches\.", path)
            if path.name != "vault.js":
                self.assertNotIn("indexedDB", code, path)

    def test_an_app_of_its_own(self):
        manifest = json.loads((APP / "manifest.webmanifest").read_text())
        self.assertEqual((manifest["name"], manifest["start_url"], manifest["scope"], manifest["display"]), ("LIFE SOLVER", "./", "./", "standalone"))
        listed = re.findall(r'"([\w./-]+\.\w+)"', (APP / "sw.js").read_text())
        for name in listed + [i["src"] for i in manifest["icons"]]:
            self.assertTrue((APP / name).is_file(), name)
        self.assertLessEqual({p.name for p in APP.glob("*.js")} - {"sw.js"} | {"base.css", "style.css"}, set(listed))

    def test_other_apps_only_link_to_it(self):
        """NEXUS and the public list of apps (#211) may hold the way in and nothing else."""
        found = [(p.relative_to(ROOT / "docs").as_posix(), line.strip()) for p in (ROOT / "docs").glob("*/**/*")
                 if p.suffix in (".html", ".js", ".json") and APP not in p.parents and "status" not in p.parts
                 for line in p.read_text().splitlines() if "life-solver" in line]
        links = [line for f, line in found if f != "install/projects.json"]
        self.assertEqual(len(links), 1, found)
        self.assertIn('href="../life-solver/"', links[0])

    def test_browser(self):
        if subprocess.run(["node", "-e", "require('playwright')"], cwd=ROOT, capture_output=True).returncode:
            self.skipTest("Playwright가 없습니다")
        for script in ("tests/life_solver.browser.cjs", "tests/life_consult.browser.cjs"):
            with self.subTest(script):
                done = subprocess.run(["node", script], cwd=ROOT, capture_output=True, text=True, timeout=240)
                self.assertEqual(done.returncode, 0, done.stdout + done.stderr)


if __name__ == "__main__":
    unittest.main()
