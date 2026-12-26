import json
import pathlib
import re
import subprocess
import sys
import unittest

ROOT = pathlib.Path(__file__).parents[1]
APP = ROOT / "docs" / "archive"
sys.path.insert(0, str(ROOT / "scripts"))
import archive_demo  # noqa: E402
import dashboard_version  # noqa: E402

FIX = "python3 scripts/archive_demo.py 를 실행하세요"
BY_HAND = {"index.html", "manifest.webmanifest", "sw.js", "api.js", "demo.css"}


class ArchiveDemo(unittest.TestCase):
    def test_same_screen_as_the_program_and_nothing_else(self):
        made = archive_demo.made()
        for name, content in made.items():
            self.assertEqual((APP / name).read_bytes(), content, f"{name}: {FIX}")
        found = {p.relative_to(APP).as_posix() for p in APP.rglob("*") if p.is_file()}
        self.assertEqual(found, BY_HAND | set(made))
        self.assertEqual({v.split("-")[1] for v in dashboard_version.current(APP)}, {dashboard_version.digest(APP)}, FIX)

    def test_only_made_up_videos_and_the_public_test_are_published(self):
        videos = archive_demo.records()["videos"]
        real = [v for v in videos if "SYNTH-" not in v["url"]]
        self.assertEqual([v["url"] for v in real], ["https://www.youtube.com/watch?v=WP6g1zump_o"])
        self.assertTrue(all("SYNTH-" in v["url"] and "[가상]" in v["title"] for v in videos if v not in real))
        # Nothing about the owner, and GPT's review as it was: not approved, original not opened.
        self.assertEqual([(v["state"], v["note"], v["interest"], v["analysis"]["review"]["owner"]) for v in real], [("rejected", "", None, False)])
        self.assertIn("원본 미열람", real[0]["analysis"]["review"]["reviewer"])

    def test_sends_and_keeps_nothing(self):
        page = (APP / "index.html").read_text()
        self.assertIn("connect-src 'none'", page)
        self.assertFalse(re.findall(r'(?:src|href)="(?:/|http)', page))
        for path in APP.glob("*.js"):
            self.assertNotRegex(path.read_text(), r"localStorage|sessionStorage|indexedDB|document\.cookie|sendBeacon|WebSocket", path)
        self.assertNotRegex((APP / "app.js").read_text() + (APP / "api.js").read_text(), r"fetch\(|XMLHttpRequest")

    def test_same_sections_and_links_as_the_program(self):
        titles = [*archive_demo.KEPT, "Daily English", "GPT 활용", "여행 기록", "AI 영어 회화 문법", "it"]
        links = ["https://youtu.be/SYNTH-demo1?si=x", "https://m.youtube.com/shorts/SYNTH-demo1", "https://youtube.com/watch?v=short",
                 "https://www.youtube.com/@channel", "javascript:alert(1)", "https://youtu.be.evil.example/SYNTH-demo1"]
        code = ("import { section, identify } from './docs/archive/api.js'; const [t, l] = JSON.parse(process.argv[1]);"
                "const id = x => { try { return identify(x).id } catch { return null } };"
                "console.log(JSON.stringify([t.map(section), l.map(id)]))")
        done = subprocess.run(["node", "--input-type=module", "-e", code, "--", json.dumps([titles, links])],
                              cwd=ROOT, capture_output=True, text=True, timeout=60)
        self.assertEqual(done.returncode, 0, done.stderr)
        sections, ids = json.loads(done.stdout)
        self.assertEqual(sections, [archive_demo.archive.section(t) or "미분류" for t in titles])

        def known(link):
            try:
                return archive_demo.archive.identify(link)[0]
            except archive_demo.archive.Bad:
                return None
        self.assertEqual(ids[:5], [known(x) for x in links[:5]])
        self.assertIsNone(ids[5])  # The demo takes YouTube links only.

    def test_separate_app(self):
        mine = json.loads((APP / "manifest.webmanifest").read_text())
        self.assertEqual((mine["id"], mine["scope"]), ("/AB-Management-Test/archive/", "./"))
        prefix = [re.search(r'PREFIX = "([^"]+)"', p.read_text())[1] for p in (
            *(ROOT / "docs" / d / "sw.js" for d in ("archive", "logos", "dashboard")), archive_demo.SOURCE / "web" / "sw.js")]
        self.assertEqual(len(set(prefix)), 4)
        self.assertFalse([a for a in prefix for b in prefix if a != b and a.startswith(b)])

    def test_browser(self):
        if subprocess.run(["node", "-e", "require('playwright')"], cwd=ROOT, capture_output=True).returncode:
            self.skipTest("Playwright가 없습니다")
        done = subprocess.run(["node", "tests/archive_demo.browser.cjs"], cwd=ROOT, capture_output=True, text=True, timeout=240)
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)


if __name__ == "__main__":
    unittest.main()
