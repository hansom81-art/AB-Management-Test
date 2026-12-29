import json
import os
import pathlib
import subprocess
import sys
import tempfile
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

    def test_the_codex_check_names_the_way_of_login_and_shows_nothing_else(self):
        """#316: a fake Codex answers as the real one does (codex-rs/cli/src/login.rs, 0.180.0). No model, no raw output."""
        command = (ROOT / "scripts/codex_login_check.sh").read_text(encoding="utf-8")
        fake = """#!/bin/sh
echo "$*" >> "$CALLS"
[ "$1" = --version ] && { echo "codex-cli 0.180.0"; exit 0; }
[ "$*" = "login status" ] || exit 99
[ -n "$CODEX_ACCESS_TOKEN" ] && { echo "$WITH_KEY" >&2; exit "$WITH_CODE"; }
echo "WARNING: hidden-warning" >&2; printf "%b\\n" "$SAYS" >&2; exit "$CODE"
"""
        cases = [("Logged in using ChatGPT", 0, "ChatGPT 로그인"), ("Logged in using ChatGPT (Plus) hidden@example", 0, "ChatGPT 로그인"),
                 ("API key configured - hidden***00000\\nAuthentication is checked when you send a request.", 0, "API 키"),
                 ("Logged in using an API key - hidden***00000", 0, "API 키"), ("Not logged in", 1, "로그인 안 됨"),
                 ("Logged in using personal access token", 0, "그 밖의 로그인"), ("Logged in using Amazon Bedrock API key", 0, "그 밖의 로그인"),
                 ("Logged in using workload identity\\nAccount email: hidden@example", 0, "그 밖의 로그인"),
                 ("Signed in: hidden", 0, "로그인됨, 방식 문구가 바뀜"), ("Logged in using ChatGPT", 1, "확인 중 오류"),
                 ("Error checking login status: hidden", 1, "확인 중 오류"), ("", 124, "시간 초과")]
        with tempfile.TemporaryDirectory() as d:
            calls, codex = pathlib.Path(d, "calls"), pathlib.Path(d, "codex")

            def run(says, code, **more):
                calls.write_text("")
                env = {"PATH": f"{d}:/usr/bin:/bin", "HOME": d, "CALLS": str(calls), "SAYS": says, "CODE": str(code), **more}
                done = [subprocess.run([shell, "-c", command], env=env, capture_output=True, text=True, timeout=60) for shell in ("bash", "sh")]
                self.assertEqual(done[0].stdout, done[1].stdout)
                for one in done:
                    self.assertEqual((one.returncode, one.stderr), (0, ""))
                return done[0].stdout

            self.assertEqual(run("", 0), "진단 끝: Codex를 찾지 못함\n")
            codex.write_text(fake)
            os.chmod(codex, 0o755)
            for says, code, kind in cases:
                self.assertEqual(run(says, code), f"버전: 0.180.0\n그대로: {kind} (종료 코드 {code})\n키 설정을 빼고: {kind} (종료 코드 {code})\n진단 끝\n", says)
                self.assertEqual(set(calls.read_text().splitlines()), {"--version", "login status"})
            # A key in the environment hides the kept login. The check that stopped at #298 could not tell this apart.
            seen = run("Logged in using ChatGPT", 0, CODEX_ACCESS_TOKEN="hidden", WITH_KEY="Error checking login status: hidden", WITH_CODE="1")
            self.assertIn("그대로: 확인 중 오류 (종료 코드 1)\n키 설정을 빼고: ChatGPT 로그인 (종료 코드 0)", seen)

    def test_a_guide_does_not_ask_again_for_what_was_done(self):
        """#342: both apps of #302 are installed, so only the address is asked. #340: the ping and the login check of #298 were done,
        and a login code must not pass another AI."""
        read = lambda name: (ROOT / "docs/guides" / name).read_text(encoding="utf-8")
        self.assertFalse((ROOT / "docs/guides/records-install.json").exists())
        guide = json.loads(read("records-link.json"))
        steps = json.dumps(guide["steps"], ensure_ascii=False)
        for done in ("script.new", "setup", "배포", "링크 등록", "실제 자료 허용"):
            self.assertNotIn(done, steps)
        self.assertIn("공동 일정 시트 주소", steps)
        self.assertTrue(any("실제 자료 허용" in p and "아니오" in p for p in guide["prepare"]))
        self.assertNotRegex(json.dumps(guide), r"spreadsheets/d/|/macros/s/")
        for path in REAL:
            self.assertNotRegex(read(path.name).lower(), "codex|device-auth", path.name)
        page = (ROOT / "docs/workspace/records/index.html").read_text(encoding="utf-8")
        self.assertLess(page.index("배포 관리"), page.index("https://script.new"))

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
