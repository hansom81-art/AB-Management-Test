import json
import pathlib
import re
import subprocess
import sys
import unittest

ROOT = pathlib.Path(__file__).parents[1]
sys.path.insert(0, str(ROOT / "prototypes" / "work-intake"))
import intake  # noqa: E402

SOURCE = ROOT / "prototypes" / "work-records"
SAMPLES = ["900101-1234567", "010-1234-5678", "01012345678", "+82 10", "02-123-4567", "1234-5678-1234-5678", "a@b.co", "이름@회사.한국", "비밀번호는 x", "비밀번호: x",
           "token=abc", "sk-abcdefgh12", "가sk-abcdefgh12", "ghp_abcdefgh", "환자", "차트 번호", "등록번호", "12/21 회의", "2026-12-21", "예산 1234567", "3층 회의실", "desk-abcdefgh12"]


def node(*args, **more):
    return subprocess.run(["node", *args], cwd=ROOT, capture_output=True, text=True, timeout=240, **more)


class WorkRecords(unittest.TestCase):
    def test_published_code_is_current(self):
        done = subprocess.run([sys.executable, "-c", "import sys; sys.path.insert(0, 'prototypes/work-records'); import build; print(build.TARGET.read_text() == build.module())"],
                              cwd=ROOT, capture_output=True, text=True)
        self.assertEqual(done.stdout.strip(), "True", "python3 prototypes/work-records/build.py를 실행하세요 " + done.stderr)

    def test_the_editor_accepts_the_code(self):
        done = node("--expose-internals", "tests/apps_script_syntax.cjs", "docs/workspace/records/code.js")
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)

    def test_no_address_or_account_is_published(self):
        for path in [*SOURCE.glob("*.*"), *(ROOT / "docs" / "workspace" / "records").glob("*"), ROOT / "docs" / "workspace" / "recorddemo.js"]:
            self.assertNotRegex(path.read_text(), r"/macros/s/|spreadsheets/d/|@(?:gmail|naver)", path)
        manual = (SOURCE / "manual.txt").read_text()
        self.assertTrue(all(re.match(r"GPT에게|\d+\. ", line) for line in manual.strip().split("\n")))

    def test_the_same_private_words_as_the_intake(self):
        done = node("--input-type=module", "-e", 'import { secretsIn } from "./docs/workspace/records.js"; console.log(JSON.stringify(JSON.parse(process.argv[1]).map(secretsIn)))', json.dumps(SAMPLES))
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertEqual(json.loads(done.stdout), [intake.sensitive({"text": s}) for s in SAMPLES])

    def test_calls_of_the_existing_intake_join_the_days(self):
        """The rows of from_calls.py over the made-up calls of #64, through the same rules."""
        sys.path.insert(0, str(SOURCE))
        import from_calls
        folder = ROOT / "prototypes" / "call-log" / "synthetic"
        rows = from_calls.rows(folder)
        self.assertEqual(rows, from_calls.rows(folder))
        code = """import { replayDays, recOps, itemsOf, REC_COLUMNS } from "./docs/workspace/records.js";
const rows = JSON.parse(process.argv[1]), { days, odd } = replayDays(recOps([Object.values(REC_COLUMNS), ...rows, ...rows]));
console.log(JSON.stringify({ odd, held: [...days.values()].flatMap(d => d.runs.flatMap(r => r.held)), chats: [...days.values()].map(d => d.result), items: [...days.values()].flatMap(itemsOf) }));"""
        done = node("--input-type=module", "-e", code, json.dumps(rows))
        self.assertEqual(done.returncode, 0, done.stderr)
        got = json.loads(done.stdout)
        self.assertEqual((got["odd"], got["held"], set(got["chats"])), ([], [], {None}))
        self.assertIn("견적서 받아서 검토하기", [i["title"] for i in got["items"]])
        hidden = {c["ref"] for p in folder.glob("*.json") for c in json.loads(p.read_text())["calls"] if c["kind"] in ("personal", "unsure")}
        self.assertTrue(hidden)
        self.assertFalse(hidden & {i["ref"] for i in got["items"]})

    def test_rules_and_server(self):
        done = node("tests/work_records.cjs")
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)

    def test_private_page_in_a_browser(self):
        if node("-e", "require('playwright')").returncode:
            self.skipTest("Playwright가 없습니다")
        for name in ("work_records", "mine", "record_views"):
            with self.subTest(name):
                done = node(f"tests/{name}.browser.cjs")
                self.assertEqual(done.returncode, 0, done.stdout + done.stderr)


if __name__ == "__main__":
    unittest.main()
