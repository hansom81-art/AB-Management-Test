import json
import pathlib
import re
import subprocess
import sys
import tempfile
import unittest

ROOT = pathlib.Path(__file__).parents[1]
STAFF = ROOT / "docs" / "workspace" / "staff"
# The pattern for a text, read back with zxing-cpp on 2026-12-31 (also for 271 bytes and for Korean).
QR = """
import { qr } from "./docs/workspace/staff/qr.js";
import { createHash } from "node:crypto";
console.log(createHash("sha256").update(JSON.stringify(qr("https://example.com/#SYNTHETIC"))).digest("hex"));
"""


def node(*args, **more):
    return subprocess.run(["node", *args], cwd=ROOT, capture_output=True, text=True, timeout=240, **more)


class StaffGate(unittest.TestCase):
    def test_published_code_is_current(self):
        done = subprocess.run([sys.executable, "-c", "import sys; sys.path.insert(0, 'prototypes/staff-gate'); import build; print(build.TARGET.read_text() == build.module())"],
                              cwd=ROOT, capture_output=True, text=True)
        self.assertEqual(done.stdout.strip(), "True", "python3 prototypes/staff-gate/build.py를 실행하세요 " + done.stderr)

    def test_the_editor_accepts_the_code(self):
        done = node("--expose-internals", "tests/apps_script_syntax.cjs", "docs/workspace/staff/code.js")
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)

    def test_no_address_account_or_client_is_published(self):
        for path in [*(ROOT / "prototypes" / "staff-gate").glob("*.*"), *STAFF.glob("*")]:
            self.assertNotRegex(path.read_text(), r"/macros/s/[\w-]{10,}|spreadsheets/d/[\w-]{20,}|[\w.]+@(?:gmail|naver)|\d+-\w+\.apps\.googleusercontent", path)

    def test_a_visitor_can_call_nothing_but_the_two_entrances(self):
        """With HtmlService any visitor could call the script's functions in the owner's name."""
        server = "".join((ROOT / "prototypes" / "staff-gate" / name).read_text() for name in ("server.js", "token.js"))
        self.assertNotIn("HtmlService.", server)
        self.assertEqual(set(re.findall(r"^function (\w*[^\W_])\(", server, re.M)), {"setup", "openGate", "sample", "halt", "doGet", "doPost"})  # all but the last two refuse everybody but the owner in the editor

    def test_the_screen_keeps_no_work_and_sends_only_to_google(self):
        page = (STAFF / "index.html").read_text()
        policy = re.search(r'Security-Policy" content="([^"]+)"', page)[1]
        self.assertIn("default-src 'none'", policy)
        self.assertNotIn("unsafe", policy)
        self.assertEqual({re.sub(r"^https://([^/]+).*", r"\1", s) for s in re.findall(r"https://\S+?(?=[; ]|$)", policy)},
                         {"accounts.google.com", "script.google.com", "script.googleusercontent.com", "www.googleapis.com"})
        for name in ("staff.js", "drive.js", "qr.js", "setup.js"):
            self.assertNotRegex((STAFF / name).read_text(), r"innerHTML|document\.cookie|indexedDB|caches\.|sendBeacon", name)

    def test_qr(self):
        done = node("--input-type=module", "-e", QR)
        self.assertEqual(done.stdout.strip(), "ff9429530f34801eeac4f196a910f09866eb319cea8e4fe2941c00752975a62c", done.stderr)

    def test_server(self):
        done = node("tests/staff_gate.cjs")
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)

    def test_shared_menu(self):
        done = node("tests/staff_menu.cjs")
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)

    def test_closed_stopped_and_every_account(self):
        done = node("tests/staff_launch.cjs")
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)

    def test_no_address_is_published_and_a_wrong_one_is_refused(self):
        """The screen of this repository stays shut, and the address of the real one is in no file here (#402)."""
        bad = ["", "https://hansom81-art.github.io", "http://staff.example", "https://staff.example/", "https://staff.example/app", "https://staff.example:8443", "https://STAFF.example", "https://localhost"]
        # A process of its own: several prototypes have a module named build.
        done = subprocess.run([sys.executable, "-c", "import json, sys; sys.path.insert(0, 'prototypes/staff-gate'); import site_files as s; print(json.dumps([s.value('HOME'), [bool(s.wrong(a)) for a in sys.argv[1:]]]))",
                               *bad, "https://staff.example"], cwd=ROOT, capture_output=True, text=True)
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertEqual(json.loads(done.stdout), ["", [True] * len(bad) + [False]])
        with tempfile.TemporaryDirectory() as folder:
            done = subprocess.run([sys.executable, "prototypes/staff-gate/site_files.py", folder + "/site"], cwd=ROOT, capture_output=True, text=True)
            self.assertEqual(done.returncode, 1)
            self.assertFalse(pathlib.Path(folder, "site").exists())
            # What the workflow of the organization runs.
            done = subprocess.run([sys.executable, "prototypes/staff-gate/site_files.py", folder + "/site", "--home", "https://synthetic-org.github.io"], cwd=ROOT, capture_output=True, text=True)
            self.assertEqual(done.returncode, 0, done.stderr)
            made = pathlib.Path(folder, "site", "staff")
            self.assertIn('const HOME = "https://synthetic-org.github.io";', (made / "origin.js").read_text())
            for name in ("board", "ledger"):
                self.assertNotRegex((made / f"{name}.html").read_text(), r"<script>|<style>|https?://")
                self.assertIn("parent.staffBoard()", (made / f"{name}.js").read_text())
            self.assertFalse(list(made.parent.rglob("setup*")) + list(made.parent.rglob("code.js")))

    def test_a_registered_screen_can_send_nothing(self):
        policy = re.search(r'Security-Policy" content="([^"]+)"', (STAFF / "page.html").read_text())[1]
        self.assertIn("default-src 'none'", policy)
        self.assertIn("connect-src 'none'", policy)
        self.assertNotRegex(policy, r"https?:|'self'")
        self.assertIn('sandbox: "allow-scripts"', (STAFF / "staff.js").read_text())

    def test_the_manifest_opens_nothing_by_itself(self):
        manifest = json.loads((ROOT / "prototypes" / "staff-gate" / "appsscript.json").read_text())
        self.assertEqual(manifest["webapp"], {"access": "MYSELF", "executeAs": "USER_DEPLOYING"})
        self.assertEqual(manifest["urlFetchWhitelist"], ["https://www.googleapis.com/oauth2/v3/"])
        self.assertEqual({s.rsplit("/", 1)[-1] for s in manifest["oauthScopes"]}, {"openid", "userinfo.email", "spreadsheets", "script.external_request"})

    def test_a_schedule_belongs_to_the_account_not_to_the_name(self):
        done = node("tests/staff_identity.cjs")
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)

    def test_a_sign_in_is_good_once(self):
        done = node("tests/staff_signin.cjs")
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)

    def test_devices_and_accounts_in_browsers(self):
        if node("-e", "require('playwright')").returncode:
            self.skipTest("Playwright가 없습니다")
        done = node("tests/staff_gate.browser.cjs")
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)


if __name__ == "__main__":
    unittest.main()
