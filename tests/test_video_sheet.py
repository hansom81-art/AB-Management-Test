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

    def test_the_copy_to_paste_is_the_built_one(self):
        """The guide hands the owner sheet/install, so an old copy there would be installed."""
        with tempfile.TemporaryDirectory() as folder:
            self.passes(sys.executable, str(SHEET / "build.py"), folder)
            for name in ("Code.gs", "appsscript.json"):
                self.assertEqual(pathlib.Path(folder, name).read_text(encoding="utf-8"), (SHEET / "install" / name).read_text(encoding="utf-8"),
                                 "python3 prototypes/video-knowledge-archive/sheet/build.py prototypes/video-knowledge-archive/sheet/install")
        guide = json.loads((ROOT / "docs/guides/bch-sheet.json").read_text(encoding="utf-8"))
        pasted = [c["text"] for s in guide["steps"] for c in s.get("copy", []) if "oauthScopes" in c["text"]]
        self.assertEqual([json.loads(p) for p in pasted], [json.loads((SHEET / "appsscript.json").read_text(encoding="utf-8"))])

    def test_only_these_google_services_are_used(self):
        """What the privacy words on the page and docs/video-archive-sheet.md promise: Sheets alone, no Drive API, nothing sent, no trigger."""
        manifest = json.loads((SHEET / "appsscript.json").read_text(encoding="utf-8"))
        self.assertEqual(manifest["webapp"], {"access": "MYSELF", "executeAs": "USER_DEPLOYING"})
        self.assertEqual(sorted(s.rsplit("/", 1)[1] for s in manifest["oauthScopes"]), ["drive.file", "userinfo.email"])
        self.assertEqual([s["userSymbol"] for s in manifest["dependencies"]["enabledAdvancedServices"]], ["Sheets"])
        code = re.sub(r"^\s*//.*$", "", (SHEET / "server.js").read_text(encoding="utf-8"), flags=re.M)
        used = set(re.findall(r"(?<![\w.])([A-Z][a-z]\w*)\.", code)) - {"Object", "Array", "Math"}
        self.assertEqual(used, {"Sheets", "PropertiesService", "LockService", "Session", "Utilities", "HtmlService"})
        self.assertEqual(set(re.findall(r"Sheets\.Spreadsheets\.([\w.]+)\(", code)), {"create", "batchUpdate", "Values.batchUpdate", "Values.batchGet"})

    def test_no_address_or_account_is_published(self):
        for path in [*SHEET.glob("*.*"), *(SHEET / "install").glob("*"), ROOT / "docs/guides/bch-sheet.json"]:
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
