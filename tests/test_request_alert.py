import json
import pathlib
import re
import subprocess
import sys
import tempfile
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

    def test_hosted_ledger_in_a_browser(self):
        if node("-e", "require('playwright')").returncode:
            self.skipTest("Playwright가 없습니다")
        done = node("tests/hosted_ledger.browser.cjs")
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)

    def syntax(self, path):
        return node("--expose-internals", "tests/apps_script_syntax.cjs", str(path))

    def test_the_editor_of_apps_script_accepts_the_published_code(self):
        done = self.syntax(build.TARGET)
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)

    def test_the_syntax_check_finds_what_the_editor_refuses(self):
        good = "function doGet() {}\nfunction f(a) { return { ...a, b: a.b ?? 1 }; }\n"
        bad = {"a.b ??= 1;": "Unexpected token", "a ||= 1;": "Unexpected token", "a &&= 1;": "Unexpected token", "a = 1n;": "BigInt literal",
               "a = 1_000;": "after number", "class A { b = 1 }": "Unexpected token", "a?.b;": "optional chaining", "try {} catch {}": "catch without",
               "a.at(-1);": "newer method", 'const g = () => 1; call("g");': "g is not a function declaration"}
        with tempfile.TemporaryDirectory() as folder:
            path = pathlib.Path(folder, "Code.gs")
            for line, words in {"": "ok", **bad}.items():
                path.write_text(good + line)
                done = self.syntax(path)
                self.assertEqual((done.returncode, words in done.stdout), (1 if line else 0, True), f"{line} {done.stdout}{done.stderr}")

    def test_reads_the_sheet_only_and_opens_to_the_owner_only(self):
        manifest = json.loads((HERE / "appsscript.json").read_text())
        self.assertEqual(manifest["webapp"], {"access": "MYSELF", "executeAs": "USER_DEPLOYING"})
        scopes = {s.rsplit("/", 1)[1] for s in manifest["oauthScopes"]}
        self.assertEqual(scopes, {"spreadsheets.readonly", "script.external_request", "script.scriptapp", "script.send_mail", "userinfo.email"})
        code = "".join((HERE / n).read_text() for n in ("rules.js", "push.js", "server.js"))
        self.assertNotRegex(code, r"SpreadsheetApp|DriveApp|GmailApp|console\.log|Logger\.")
        self.assertEqual(re.findall(r"UrlFetchApp\.fetch\((\S+),", code), ["d.endpoint", "NEWS"])

    def test_no_sheet_address_or_secret_in_the_repository(self):
        for path in [*HERE.glob("*.*"), *ALERT.glob("*"), *ROOT.glob("tests/request_alert*"), ROOT / "docs" / "request-alert.md"]:
            for found in re.findall(r"spreadsheets/d/([\w-]{20,})|macros/s/([\w-]{20,})", path.read_text()):
                self.assertEqual("".join(found), "1234567890abcdefghijklmn", path)

    def test_the_public_page_sends_and_keeps_nothing(self):
        self.assertIn("connect-src 'none'", (ALERT / "index.html").read_text())
        for path in (ALERT / "alert.js", ALERT / "sw.js"):
            self.assertNotRegex(path.read_text(), r"localStorage|sessionStorage|indexedDB|caches|document\.cookie|innerHTML|fetch\(|XMLHttpRequest|sendBeacon", path)

    def test_the_phone_keeps_only_the_address_of_the_screen(self):
        code = (ALERT / "door.js").read_text()
        self.assertEqual(re.findall(r"\.put\(([^)]*)\)", code), ['app, "app"'])
        for name in ("alert.js", "sw.js"):
            for value in re.findall(r"requestDoor\.set\(([\w.]+)\)", (ALERT / name).read_text()):
                self.assertRegex((ALERT / name).read_text(), rf"if \(APP\.test\({re.escape(value)}\)\)[^\n]*requestDoor\.set\({re.escape(value)}\)")

    def test_the_copied_code_is_current(self):
        self.assertTrue(build.TARGET.read_text() == build.module(), "python3 prototypes/request-alert/build.py를 실행하세요")
        self.assertEqual(build.LATEST.read_text(), build.latest(), "python3 prototypes/request-alert/build.py를 실행하세요")

    def test_builds_one_file(self):
        code = build.code()
        self.assertEqual(code.count("/*START*/null"), 2)  # where it is put and where it is filled in
        self.assertNotIn("/*BASE*/", code)
        self.assertRegex(code, r"^// AB WORKSPACE 업무 요청 알림 · 코드 버전 [0-9a-f]{8}\n")


if __name__ == "__main__":
    unittest.main()
