import pathlib
import re
import subprocess
import sys
import unittest

ROOT = pathlib.Path(__file__).parents[1]
sys.path.insert(0, str(ROOT / "prototypes" / "shared-schedule"))


def node(*args, **more):
    return subprocess.run(["node", *args], cwd=ROOT, capture_output=True, text=True, timeout=240, **more)


class SharedSchedule(unittest.TestCase):
    def test_published_code_is_current(self):
        done = subprocess.run([sys.executable, "-c", "import sys; sys.path.insert(0, 'prototypes/shared-schedule'); import build; print(build.TARGET.read_text() == build.module())"],
                              cwd=ROOT, capture_output=True, text=True)
        self.assertEqual(done.stdout.strip(), "True", "python3 prototypes/shared-schedule/build.py를 실행하세요 " + done.stderr)

    def test_the_editor_accepts_the_code(self):
        done = node("--expose-internals", "tests/apps_script_syntax.cjs", "docs/workspace/plan/code.js")
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)

    def test_no_address_or_account_is_published(self):
        for path in [*(ROOT / "prototypes" / "shared-schedule").glob("*.*"), *(ROOT / "docs" / "workspace" / "plan").glob("*")]:
            self.assertNotRegex(path.read_text(), r"/macros/s/|spreadsheets/d/|@(?:gmail|naver)", path)
        manual = (ROOT / "prototypes" / "shared-schedule" / "manual.txt").read_text()
        self.assertTrue(all(re.match(r"GPT에게|\d+\. ", line) for line in manual.strip().split("\n")))

    def test_rules_and_server(self):
        done = node("tests/shared_schedule.cjs")
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)

    def test_two_accounts_in_browsers(self):
        if node("-e", "require('playwright')").returncode:
            self.skipTest("Playwright가 없습니다")
        done = node("tests/shared_schedule.browser.cjs")
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)


if __name__ == "__main__":
    unittest.main()
