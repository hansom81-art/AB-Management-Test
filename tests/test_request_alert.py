import json
import pathlib
import re
import subprocess
import sys
import unittest

ROOT = pathlib.Path(__file__).parents[1]
HERE, ALERT = ROOT / "prototypes" / "request-alert", ROOT / "docs" / "workspace" / "alert"
sys.path.insert(0, str(HERE))
import build  # noqa: E402


def node(*args):
    return subprocess.run(["node", *args], cwd=ROOT, capture_output=True, text=True, timeout=240)


class RequestAlert(unittest.TestCase):
    def test_scenarios(self):
        done = node("--test", "tests/request_alert.cjs")
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)

    def test_browser(self):
        if node("-e", "require('playwright')").returncode:
            self.skipTest("Playwright가 없습니다")
        done = node("tests/request_alert.browser.cjs")
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)

    def test_reads_the_sheet_only_and_opens_to_the_owner_only(self):
        manifest = json.loads((HERE / "appsscript.json").read_text())
        self.assertEqual(manifest["webapp"], {"access": "MYSELF", "executeAs": "USER_DEPLOYING"})
        scopes = {s.rsplit("/", 1)[1] for s in manifest["oauthScopes"]}
        self.assertEqual(scopes, {"spreadsheets.readonly", "script.external_request", "script.scriptapp", "script.send_mail", "userinfo.email"})
        code = "".join((HERE / n).read_text() for n in ("rules.js", "push.js", "server.js"))
        self.assertNotRegex(code, r"SpreadsheetApp|DriveApp|GmailApp|console\.log|Logger\.")
        self.assertEqual(re.findall(r"UrlFetchApp\.fetch\((\S+),", code), ["d.endpoint"])

    def test_no_sheet_address_or_secret_in_the_repository(self):
        for path in [*HERE.glob("*.*"), *ALERT.glob("*"), *ROOT.glob("tests/request_alert*"), ROOT / "docs" / "request-alert.md"]:
            for found in re.findall(r"spreadsheets/d/([\w-]{20,})|macros/s/([\w-]{20,})", path.read_text()):
                self.assertEqual("".join(found), "1234567890abcdefghijklmn", path)

    def test_the_public_page_sends_and_keeps_nothing(self):
        self.assertIn("connect-src 'none'", (ALERT / "index.html").read_text())
        for path in (ALERT / "alert.js", ALERT / "sw.js"):
            self.assertNotRegex(path.read_text(), r"localStorage|sessionStorage|indexedDB|caches|document\.cookie|innerHTML|fetch\(|XMLHttpRequest|sendBeacon", path)

    def test_the_copied_code_is_current(self):
        self.assertTrue(build.TARGET.read_text() == build.module(), "python3 prototypes/request-alert/build.py를 실행하세요")

    def test_builds_one_file(self):
        code = build.code()
        self.assertEqual(code.count("/*START*/null"), 2)  # where it is put and where it is filled in
        self.assertNotIn("/*BASE*/", code)


if __name__ == "__main__":
    unittest.main()
