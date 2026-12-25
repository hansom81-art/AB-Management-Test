import json
import pathlib
import re
import struct
import subprocess
import sys
import unittest

ROOT = pathlib.Path(__file__).parents[1]
APP = ROOT / "docs" / "dashboard"
sys.path.insert(0, str(ROOT / "scripts" / "agent-run"))
import agent_run as ar  # noqa: E402
import work  # noqa: E402


def node(code, data):
    done = subprocess.run(["node", "--input-type=module", "-e", code, "--", json.dumps(data)],
                          cwd=ROOT, capture_output=True, text=True, timeout=60)
    if done.returncode:
        raise AssertionError(done.stderr)
    return json.loads(done.stdout)


class Dashboard(unittest.TestCase):
    def test_javascript(self):
        done = subprocess.run(["node", "--test", "tests/dashboard.test.mjs"], cwd=ROOT,
                              capture_output=True, text=True, timeout=120)
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)

    def test_reads_what_agent_run_writes(self):
        out = []
        for number, state in enumerate(ar.NEXT, 1):
            at = "2026-12-25T00:00:00Z"
            out.append({"id": number, "user": {"login": "hansom81-art"},
                        "issue_url": "https://api.github.com/repos/x/y/issues/7",
                        "body": ar.render({"task_id": "AB-7", "issue": 7, "state": state,
                                           "created_at": at, "heartbeat_at": at, "attempt": 1,
                                           "run_id": "session_abcdefgh", "reason": "a --> b",
                                           "history": [{"at": at, "event": state}]})})
        read = node("import {readComment} from './docs/dashboard/model.js';"
                    "console.log(JSON.stringify(JSON.parse(process.argv.at(-1)).map(readComment)))", out)
        self.assertEqual([r["state"] for r in read], list(ar.NEXT))
        self.assertEqual({r["reason"] for r in read}, {"a --> b"})

    def test_links_issues_like_work_py(self):
        bodies = ["후속: #3\n요청: 가\n구분: 시험", "업무: W-2", "#4의 후속 지시", "후속: 없음",
                  "내용만", "후속 : #5\r\n구분: 개발", None]
        raws = [{"number": 9, "title": "t", "body": b, "state": "open",
                 "created_at": "2026-12-25T00:00:00Z"} for b in bodies]
        read = node("import {readIssue} from './docs/dashboard/model.js';"
                    "console.log(JSON.stringify(JSON.parse(process.argv.at(-1)).map(readIssue)))", raws)
        self.assertEqual([(r["parent"], r["scope"]) for r in read],
                         [(i["parent"], i["scope"]) for i in map(work.read_issue, raws)])

    def test_installable_from_a_subfolder(self):
        manifest = json.loads((APP / "manifest.webmanifest").read_text())
        # The name the user chose in #56. PR #57 was merged without it.
        self.assertEqual((manifest["name"], manifest["short_name"]), ("NEXUS (넥서스)", "NEXUS"))
        self.assertEqual((manifest["start_url"], manifest["scope"], manifest["display"]),
                         ("./", "./", "standalone"))
        self.assertNotIn("orientation", manifest)  # must follow folding and unfolding
        kinds = set()
        for icon in manifest["icons"]:
            data = (APP / icon["src"]).read_bytes()
            width, height = struct.unpack(">II", data[16:24])
            self.assertEqual(f"{width}x{height}", icon["sizes"])
            kinds.add((icon["sizes"], icon["purpose"]))
        self.assertEqual(kinds, {(s, p) for s in ("192x192", "512x512") for p in ("any", "maskable")})
        page = (APP / "index.html").read_text()
        self.assertIn("<h1>NEXUS</h1>", page)
        self.assertFalse(re.findall(r'(?:src|href)="(?:/|http)', page))
        for name in re.findall(r'"([\w./-]+\.\w+)"', (APP / "sw.js").read_text()):
            self.assertTrue((APP / name).is_file() or name == "sw.js", name)

    def test_no_token_and_no_html_injection(self):
        for path in APP.glob("*.js"):
            code = path.read_text()
            self.assertNotRegex(code, r"innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(")
            self.assertNotRegex(code, r"(?i)authorization|bearer|gh[pousr]_|github_pat_|localStorage")


if __name__ == "__main__":
    unittest.main()
