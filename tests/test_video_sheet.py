"""The video archive in the owner's private Google sheet, a candidate that is installed nowhere (#347). See docs/video-archive-sheet.md."""
import json
import os
import pathlib
import re
import subprocess
import sys
import tempfile
import unittest

ROOT = pathlib.Path(__file__).parents[1]
SHEET = ROOT / "prototypes" / "video-knowledge-archive" / "sheet"


def run(*args, timeout=60):
    return subprocess.run(args, cwd=ROOT, capture_output=True, text=True, timeout=timeout, env={**os.environ, "PYTHONDONTWRITEBYTECODE": "1"})


class VideoSheet(unittest.TestCase):
    def passes(self, *args, **more):
        done = run(*args, **more)
        self.assertEqual(done.returncode, 0, (done.stdout + done.stderr)[-6000:])

    def test_records_rules_and_owner(self):
        self.passes("node", "--test", "tests/video_sheet.test.mjs")

    def test_the_editor_accepts_the_code(self):
        with tempfile.TemporaryDirectory() as folder:
            self.passes(sys.executable, str(SHEET / "build.py"), folder)
            self.assertEqual(json.loads(pathlib.Path(folder, "appsscript.json").read_text())["webapp"]["access"], "MYSELF")
            self.passes("node", "--expose-internals", "tests/apps_script_syntax.cjs", f"{folder}/Code.gs")

    def test_no_address_or_account_is_published(self):
        for path in SHEET.glob("*.*"):
            self.assertNotRegex(path.read_text(encoding="utf-8"), r"/macros/s/|spreadsheets/d/|@(?:gmail|naver)", path)

    def test_every_code_of_the_server_has_words_on_the_screen(self):
        said = (ROOT / "prototypes/video-knowledge-archive/web/app.js").read_text(encoding="utf-8")
        for code in set(re.findall(r'stop_\("(\w+)"\)|error: "(\w+)"', (SHEET / "server.js").read_text(encoding="utf-8"))):
            code = "".join(code).replace("busy", "later")  # client.js: the program's own "busy" speaks of analysing.
            if code not in ("refused", "internal"):  # The page closes; a fault in the page itself.
                self.assertRegex(said, rf"\b{code}: \"")

    def test_page_in_a_browser(self):
        if run("node", "-e", "require('playwright')").returncode:
            self.skipTest("Playwright가 없습니다")
        self.passes("node", "tests/video_sheet.browser.cjs", timeout=120)


if __name__ == "__main__":
    unittest.main()
