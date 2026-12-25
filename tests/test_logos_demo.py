import json
import pathlib
import re
import subprocess
import sys
import unittest

ROOT = pathlib.Path(__file__).parents[1]
APP = ROOT / "docs" / "logos"
sys.path.insert(0, str(ROOT / "scripts"))
import dashboard_version  # noqa: E402
import logos_demo  # noqa: E402

FIX = "python3 scripts/logos_demo.py 를 실행하세요"
BY_HAND = {"index.html", "manifest.webmanifest", "sw.js", "session.js", "demo.css"}


class LogosDemo(unittest.TestCase):
    def test_same_screen_as_the_prototype_and_nothing_else(self):
        made = logos_demo.made()
        for name, content in made.items():
            self.assertEqual((APP / name).read_bytes(), content, f"{name}: {FIX}")
        found = {p.relative_to(APP).as_posix() for p in APP.rglob("*") if p.is_file()}
        self.assertEqual(found, BY_HAND | set(made))

    def test_only_synthetic_records_are_published(self):
        text = (APP / "demo.js").read_text()
        data = json.loads(text[text.index("export default ") + 15:].rstrip().rstrip(";"))
        self.assertIs(data["synthetic"], True)
        self.assertEqual(data, json.loads((logos_demo.SOURCE / "synthetic.json").read_text()))

    def test_version_follows_the_contents(self):
        versions = dashboard_version.current(APP)
        self.assertEqual({v.split("-")[1] for v in versions}, {dashboard_version.digest(APP)}, FIX)
        self.assertEqual(len(versions), 1)

    def test_sends_and_keeps_nothing(self):
        page = (APP / "index.html").read_text()
        self.assertIn("connect-src 'none'", page)
        self.assertIn("form-action 'none'", page)
        self.assertFalse(re.findall(r'(?:src|href)="(?:/|http)', page))
        for path in APP.glob("*.js"):
            code = path.read_text()
            self.assertNotRegex(code, r"localStorage|sessionStorage|indexedDB|document\.cookie|sendBeacon|WebSocket", path)
            self.assertNotRegex(code, r"https?://", path)
            if path.name != "sw.js":
                self.assertNotRegex(code, r"fetch\(|XMLHttpRequest", path)

    def test_separate_from_nexus(self):
        mine = json.loads((APP / "manifest.webmanifest").read_text())
        self.assertEqual((mine["start_url"], mine["scope"], mine["display"]), ("./", "./", "standalone"))
        self.assertIn("가상 기록", mine["name"])
        # A relative id would be resolved against the site's root and could collide with another app.
        self.assertNotIn("id", mine)
        prefix = [re.search(r'PREFIX = "([^"]+)"', (ROOT / "docs" / d / "sw.js").read_text())[1]
                  for d in ("logos", "dashboard")]
        self.assertFalse(prefix[0].startswith(prefix[1]) or prefix[1].startswith(prefix[0]))
        for name in re.findall(r'"([\w./-]+\.\w+)"', (APP / "sw.js").read_text()):
            self.assertTrue((APP / name).is_file(), name)

    def test_browser(self):
        if subprocess.run(["node", "-e", "require('playwright')"], cwd=ROOT, capture_output=True).returncode:
            self.skipTest("Playwright가 없습니다")
        done = subprocess.run(["node", "tests/logos_demo.browser.cjs"], cwd=ROOT,
                              capture_output=True, text=True, timeout=240)
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)


if __name__ == "__main__":
    unittest.main()
