import pathlib
import re
import subprocess
import sys
import tempfile
import unittest

ROOT = pathlib.Path(__file__).parents[1]
HERE = ROOT / "prototypes" / "live-ledger"
FILE = "1234567890abcdefghijklmn"


def run(*args):
    return subprocess.run(args, cwd=ROOT, capture_output=True, text=True, timeout=240)


def build(out, *more):
    return run(sys.executable, str(HERE / "build.py"), "--file", FILE, "--own", "https://claude.ai/artifact/SYNTHETIC", "--out", str(out), *more)


class LiveLedger(unittest.TestCase):
    def test_reading_and_comparing(self):
        done = run("node", "--test", "tests/live_ledger.cjs")
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)

    def test_browser(self):
        if run("node", "-e", "require('playwright')").returncode:
            self.skipTest("Playwright가 없습니다")
        with tempfile.TemporaryDirectory() as folder:
            self.assertEqual(build(folder).returncode, 0)
            done = run("node", "tests/live_ledger.browser.cjs", f"{folder}/index.html")
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)

    def test_the_page_only_reads_and_keeps_no_words(self):
        page = (HERE / "page.html").read_text()
        self.assertEqual(set(re.findall(r'ask\("(\w+)"', page)), {"get_file_metadata", "download_file_content"})
        self.assertEqual(page.count("callTool("), 1)
        self.assertNotRegex(page, r"fetch\(|XMLHttpRequest|sendBeacon|indexedDB|document\.cookie")
        self.assertEqual(sorted(re.findall(r'store\.set\("(\w+)"', page)), ["base", "base", "view"])

    def test_the_real_sheet_never_enters_the_repository(self):
        inside = build(ROOT / "docs")
        self.assertNotEqual(inside.returncode, 0)
        self.assertFalse((ROOT / "docs" / "index.html").exists() and FILE in (ROOT / "docs" / "index.html").read_text())
        for path in [*HERE.glob("*.*"), *ROOT.glob("tests/*live_ledger*"), ROOT / "docs" / "live-ledger.md"]:
            for found in re.findall(r"spreadsheets/d/([\w-]{20,})|claude\.ai/(?:public/)?artifacts?/([\w-]{10,})", path.read_text()):
                self.fail(f"{path} {found}")


if __name__ == "__main__":
    unittest.main()
