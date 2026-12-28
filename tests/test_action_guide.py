import json
import pathlib
import subprocess
import sys
import unittest

ROOT = pathlib.Path(__file__).parents[1]
sys.path.insert(0, str(ROOT / "scripts" / "agent-run"))
import agent_run as ar  # noqa: E402
import supervise  # noqa: E402
from guide import DEVICES, fault  # noqa: E402

CASES = json.loads((ROOT / "tests" / "action_guides.json").read_text(encoding="utf-8"))
REAL = sorted((ROOT / "docs" / "guides").glob("*.json"))


class ActionGuide(unittest.TestCase):
    def test_what_a_guide_must_have(self):
        for case in CASES["good"]:
            self.assertIsNone(fault(case["guide"], case.get("action", "")), case["name"])
        for case in CASES["bad"]:
            self.assertTrue(fault(case["guide"], case.get("action", "")), case["name"])

    def test_the_screen_applies_the_same_rules(self):
        cases = CASES["good"] + CASES["bad"] + [{"guide": json.loads(f.read_text(encoding="utf-8"))} for f in REAL]
        done = subprocess.run(["node", "--input-type=module", "-e",
                               "import {DEVICES, readGuide} from './docs/dashboard/guide-data.js';"
                               "const cases = JSON.parse(process.argv.at(-1));"
                               "console.log(JSON.stringify([Object.values(DEVICES).map(d => `${d.icon} ${d.label}`),"
                               "cases.map(c => Boolean(readGuide(c.guide, c.action)))]))", "--", json.dumps(cases)],
                              cwd=ROOT, capture_output=True, text=True, timeout=60)
        self.assertEqual(done.returncode, 0, done.stderr)
        labels, read = json.loads(done.stdout)
        self.assertEqual(read, [not fault(c["guide"], c.get("action", "")) for c in cases])
        self.assertEqual(labels[:4], list(DEVICES.values())[:4])

    def test_the_guides_in_use(self):
        self.assertTrue(REAL)
        for path in REAL:
            self.assertIsNone(fault(json.loads(path.read_text(encoding="utf-8"))), path.name)

    def test_the_muse_text_is_the_one_in_its_document(self):
        text = json.loads((ROOT / "docs/guides/muse-setup.json").read_text(encoding="utf-8"))["steps"][1]["copy"][0]["text"]
        self.assertIn(text, (ROOT / "docs/muse-mailbox.md").read_text(encoding="utf-8"))

    def test_the_record_shows_the_device_and_the_way_to_the_steps(self):
        at = "2026-12-28T00:00:00Z"
        rec = {"task_id": "AB-7", "issue": 7, "state": "blocked", "created_at": at, "heartbeat_at": at, "history": [], "attempt": 1,
               "run_id": "s", "needs": "권한", "action": "켠다", "guide": CASES["good"][0]["guide"]}
        body = ar.render(rec)
        self.assertIn("| 필요한 기기 | 💻 노트북에서만 가능 |", body)
        self.assertIn("dashboard/#guide-7", body)
        self.assertEqual(body.count("-->"), 1)  # "a --> b" in the guide does not end the comment
        bare = {k: v for k, v in rec.items() if k != "guide"}
        comment = {"id": 1, "user": {"login": "me"}, "body": ar.render(bare), "created_at": at, "updated_at": at}
        self.assertIn("조치 안내 보완 필요", supervise.stage(None, [comment], "me")[0])
        self.assertIn("사용자 조치 대기", supervise.stage(None, [{**comment, "body": body}], "me")[0])
        for data, words, who in (({"user": True, "guide": rec["guide"]}, "사용자 조치 대기", "me"), ({"user": True}, "조치 안내 보완 필요", "me"),
                                 ({"user": False}, "사용자 조치 아님", "me"), ({"user": False}, "조치 안내 보완 필요", "someone-else")):
            seen = {**comment, "id": 2, "user": {"login": who}, "body": f"<!-- work-review:v1 {json.dumps(data).replace('>', chr(92) + 'u003e')} -->"}
            self.assertIn(words, supervise.stage(None, [comment, seen], "me")[0])


if __name__ == "__main__":
    unittest.main()
