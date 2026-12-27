"""The gates and the audit, on synthetic issues. No request leaves this machine."""
import json
import pathlib
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, str(pathlib.Path(__file__).parents[1] / "scripts" / "agent-run"))
sys.path.insert(0, str(pathlib.Path(__file__).parent))
import agent_run as ar  # noqa: E402
import ask  # noqa: E402
import supervise  # noqa: E402
from test_agent_run import FakeGitHub, ago  # noqa: E402

URL = "https://github.com/owner/repo/actions/runs/9"
CODE, VERSION = supervise.skill_facts(supervise.SKILL.read_text(encoding="utf-8"))
PASS = {"criterion": "저장된다", "result": "pass", "evidence": URL}


class SuperviseTest(unittest.TestCase):
    def setUp(self):
        self.gh = FakeGitHub()
        self.gh.issues[7].update(created_at=ago(60), title="일", html_url="https://github.com/owner/repo/issues/7")
        self.gh.runs[9] = {"conclusion": "success"}
        self.led = ar.Ledger(self.gh, 7)

    def cli(self, *args, run="s1"):
        """The real commands, as a session runs them."""
        with (mock.patch.object(ar, "GitHub", return_value=self.gh), mock.patch.object(ar, "start_beater"),
              mock.patch("builtins.print") as out,
              mock.patch.dict("os.environ", {"CLAUDE_CODE_REMOTE_SESSION_ID": run}, clear=True)):
            code = ar.main(["--repo", "owner/repo", args[0], "--issue", "7", *args[1:]])
        return code, " ".join(str(c.args[0]) for c in out.call_args_list if c.args)

    def finish(self, criteria=None):
        note = self.gh.call("issues/7/comments", "POST", {"body": "결과"})["id"]
        if criteria is None:
            return self.cli("finish", "succeeded", "--result-comment", str(note))
        with tempfile.NamedTemporaryFile("w", suffix=".json", encoding="utf-8") as file:
            json.dump(criteria, file)
            file.flush()
            return self.cli("finish", "succeeded", "--result-comment", str(note), "--criteria", file.name)

    def write(self, text, app, issue=7):
        made = self.gh.call(f"issues/{issue}/comments", "POST", {"body": text})
        made["performed_via_github_app"] = {"slug": app}
        return made

    def begin(self):
        self.cli("claim")
        self.assertEqual(self.cli("skill", "--code", CODE)[0], 0)

    def test_nothing_runs_or_ends_before_the_skill_is_applied(self):
        self.assertIn("proactive-collaboration", self.cli("claim")[1])
        for refused in (("run", "--name", "x", "--", "true"),
                        ("finish", "blocked", "--reason", "x", "--needs", "권한", "--action", "켠다"),
                        ("skill", "--code", "deadbeef"), ("skill", "--code", VERSION)):
            self.assertEqual(self.cli(*refused)[0], 3, refused)
        self.assertEqual(self.finish([PASS])[0], 3)
        self.assertEqual(self.led.attempts()[0]["state"], "accepted")
        self.assertEqual(self.cli("skill", "--code", CODE)[0], 0)
        body = next(c["body"] for c in self.gh.comments if ar.MARK in c["body"])
        self.assertIn(f"공통 스킬 | 적용 (버전 {VERSION})", body)
        self.assertNotIn(CODE, body)  # a later session cannot copy it from the public record
        self.assertEqual(self.cli("run", "--name", "x", "--", "true")[0], 0)

    def test_a_failure_can_always_be_recorded(self):
        self.cli("claim")
        self.assertEqual(self.cli("finish", "failed", "--reason", "중복: #3")[0], 0)

    def test_the_code_in_the_skill_is_current(self):
        text = supervise.SKILL.read_text(encoding="utf-8")
        self.assertEqual(supervise.CODE.findall(text), [CODE], "python3 scripts/skill_code.py")
        self.assertNotEqual(supervise.skill_facts(text + "규칙")[0], CODE)

    def test_success_needs_every_criterion_with_evidence(self):
        self.begin()
        bad = [None, [], {}, ["x"], [{**PASS, "evidence": "확인함"}], [{**PASS, "result": "fail"}],
               [{"criterion": "휴대폰", "result": "left"}]]
        for criteria in bad:
            self.assertEqual(self.finish(criteria)[0], 3, criteria)
        self.gh.runs[9]["conclusion"] = "failure"
        self.assertIn("성공이 아닙니다", self.finish([PASS])[1])
        self.gh.runs[9]["conclusion"] = "success"
        self.assertEqual(self.finish([PASS])[0], 0)
        self.assertEqual(self.led.attempts()[0]["criteria"], [PASS])

    def test_a_finished_session_is_not_finished_work(self):
        self.begin()
        self.assertEqual(self.finish([PASS, {"criterion": "휴대폰", "result": "left", "next": "사용자가 등록"}])[0], 0)
        self.assertIn("| 휴대폰 | **남음** | 사용자가 등록 |", "".join(c["body"] for c in self.gh.comments))
        row = supervise.audit(self.gh)[0]
        self.assertEqual((row["stage"], row["attention"]), ("세션 완료 · 남은 기준 1개", True))

    def test_an_unanswered_question_stops_success(self):  # regression: #197 ended with Q-197-1 open
        self.begin()
        ask.ask(self.gh, 7, "실제 답을 주세요", "없음")
        self.assertIn("Q-7-1", self.finish([PASS])[1])
        self.assertEqual(self.led.attempts()[0]["state"], "accepted")
        self.assertEqual(self.finish([PASS, {"criterion": "GPT의 답", "result": "left",
                                             "next": "GPT가 Q-7-1에 답변"}])[0], 0)

    def test_an_answered_question_does_not_stop_success(self):
        self.begin()
        ask.ask(self.gh, 7, "실제 답을 주세요", "없음")
        self.write("답변: Q-7-1\n예", ask.GPT)
        self.assertIn("Q-7-1", self.finish([PASS])[1])  # not read yet
        ask.wait(ask.Mailbox(self.gh, 7), "Q-7-1", "s1", 0)
        self.assertEqual(self.finish([PASS])[0], 0)

    def test_an_answer_shows_whether_gpt_read_the_skill(self):
        self.begin()
        for n, (line, version) in enumerate((("적용 코드: " + CODE, VERSION), (f"적용 코드: `{CODE}`", VERSION),
                                             ("적용 코드: " + VERSION, None)), 1):
            ask.ask(self.gh, 7, f"질문 {n}", "없음")
            self.write(f"답변: Q-7-{n}\n{line}\n예", ask.GPT)
            self.assertEqual(ask.Mailbox(self.gh, 7).get(f"Q-7-{n}")["skill"], version)
        self.assertIn("적용 코드 없음 · 읽었는지 미확인", self.gh.comments[-2]["body"])

    def test_gpts_free_text_during_the_work_must_be_read(self):  # regression: #199, #195
        self.write("작업 전의 글", ask.GPT)["created_at"] = ago(60)
        self.begin()
        note = self.write("GPT 확인: 실제 양방향 수신을 시험", ask.GPT)
        ask.ask(self.gh, 7, "질문", "없음")
        got = ask.wait(ask.Mailbox(self.gh, 7), "Q-7-1", "s1", 0, since=self.led.attempts()[0]["created_at"])
        self.assertEqual(got["orders"], [f"C-{note['id']}"])
        self.assertIn(f"확인 안 된 GPT 글 C-{note['id']}", supervise.audit(self.gh)[0]["stage"])
        self.write("답변: Q-7-1\n예", ask.GPT)
        ask.wait(ask.Mailbox(self.gh, 7), "Q-7-1", "s1", 0)
        self.assertIn(f"C-{note['id']}", self.finish([PASS])[1])
        self.write(f"확인: C-{note['id']}", "claude")
        self.assertEqual(self.finish([PASS])[0], 0)

    def test_an_order_during_the_work_and_a_dead_codex_call(self):  # regression: #199
        self.begin()
        ask.ask(self.gh, 7, "Codex가 실행할 수 있습니까?", "없음")
        self.gh.login = "chatgpt-codex-connector[bot]"  # the bot's refusal is not an answer from GPT
        self.write("답변: Q-7-1\nStarting coding tasks by mentioning `@codex` is currently unavailable.", ask.GPT)
        self.gh.login = "owner"
        self.assertEqual(ask.Mailbox(self.gh, 7).get("Q-7-1")["state"], "open")
        order = self.write("GPT 추가 지시 (사용자 확정): 블록 4개를 지도 위로 이동", ask.GPT)
        code, said = self.finish([{**PASS, "criterion": "Q-7-1은 다른 방법으로 확인"}])
        self.assertEqual((code, f"C-{order['id']}" in said), (3, True))

    def test_no_caller_can_leave_the_gate_out(self):  # found by the Codex review of PR #203
        self.cli("claim")
        note = self.gh.call("issues/7/comments", "POST", {"body": "결과"})["id"]
        with self.assertRaisesRegex(ar.RunError, "공통 스킬"):
            ar.finish(self.led, "s1", "succeeded", comment=note)
        self.assertEqual(self.cli("skill", "--code", CODE)[0], 0)
        with self.assertRaisesRegex(ar.RunError, "criteria"):
            ar.finish(self.led, "s1", "succeeded", comment=note)

    def test_the_next_session_inherits_what_was_not_read(self):  # found by the same review
        self.begin()
        note = self.write("GPT 추가 지시: 순서 변경", ask.GPT)
        note["created_at"] = first = ago(30)
        rec = self.led.attempts()[0]
        rec["created_at"] = ago(60)
        self.led.save(rec)
        self.cli("finish", "failed", "--reason", "오류")
        self.cli("claim", run="s2")
        self.cli("skill", "--code", CODE, run="s2")
        self.assertLess(first, self.led.attempts()[1]["created_at"])
        self.assertIn(f"C-{note['id']}", supervise.audit(self.gh)[0]["stage"])
        self.assertEqual(ask.unread(self.led, self.led.attempts()[1]), [f"C-{note['id']}"])
        ask.ask(self.gh, 7, "질문", "없음")
        stop = ("finish", "blocked", "--reason", "x", "--question", "Q-7-1")
        self.assertIn(f"C-{note['id']}", self.cli(*stop, run="s2")[1])  # nor may it stop unread (#199)
        self.write(f"확인: C-{note['id']}", "claude")
        self.assertEqual(self.cli(*stop, run="s2")[0], 0)

    def test_a_cancelled_follow_up_does_not_hide_the_work(self):  # found by the same review
        self.gh.issues[8] = {**self.gh.issue(8), "body": "후속: #7", "state": "closed", "state_reason": "not_planned"}
        self.assertTrue(supervise.audit(self.gh)[0]["attention"])
        self.gh.issues[8].update(state="open", state_reason=None)
        rows = {r["issue"]: r for r in supervise.audit(self.gh)}
        self.assertEqual((rows[7]["attention"], rows[8]["attention"]), (False, True))

    def test_taking_over_is_not_a_recovery(self):
        self.begin()
        self.cli("finish", "failed", "--reason", "오류")
        self.cli("claim", run="s2")
        self.assertEqual(supervise.audit(self.gh)[0]["stage"], "수신 · 실행 증거 아직 없음 · 이전 실패의 복구 확인 전")
        self.assertEqual(self.cli("run", "--name", "x", "--", "true", run="s2")[0], 3)  # each session reads the skill itself

    def test_a_late_answer_after_a_finished_run_is_not_a_failure(self):  # #201, answered hours later
        self.begin()
        self.assertEqual(self.finish([PASS])[0], 0)
        self.led.create("queued", retry=True, late=["Q-7-1"])
        self.cli("claim", run="s2")
        self.assertEqual(supervise.audit(self.gh)[0]["stage"], "수신 · 실행 증거 아직 없음")
        self.cli("finish", "failed", "--reason", "오류", run="s2")
        self.cli("claim", run="s3")
        self.assertIn("이전 실패의 복구 확인 전", supervise.audit(self.gh)[0]["stage"])

    def test_an_issue_whose_event_was_lost_is_found_and_started(self):
        starts = []
        start = lambda repo, n: starts.append(n) or ("cse_s2", None)
        ar.sweep(self.gh, limit=900, start=start)
        self.assertEqual(starts, [])  # still inside the time the event may take
        self.gh.issues[7]["created_at"] = ago(1000)
        self.gh.issues[8] = {**self.gh.issue(8), "created_at": ago(ar.MISSED_LIMIT + 60)}
        ar.sweep(self.gh, limit=900, start=start)
        ar.sweep(self.gh, limit=900, start=start)
        self.assertEqual(starts, [7])  # once, and not the old issue that was left on purpose
        self.assertEqual([r["stage"] for r in supervise.audit(self.gh)],
                         ["등록만 됨 · 수신 기록 없음", "시작 대기 · 아직 수신 안 됨"])

    def test_the_audit_never_calls_registration_received(self):
        steps = []
        look = lambda: steps.append((lambda r: (r["stage"], r["session"]))(supervise.audit(self.gh)[0]))
        look()
        ar.queue(self.led)
        look()
        self.begin()
        look()
        self.cli("run", "--name", "x", "--", "true")
        look()
        rec = self.led.attempts()[0]
        rec["heartbeat_at"] = ago(ar.STALE_LIMIT + 5)
        self.led.save(rec)
        look()
        ar.sweep(self.gh)
        look()
        self.assertEqual(steps, [("등록만 됨 · 수신 기록 없음", None), ("시작 대기 · 아직 수신 안 됨", None),
                                 ("수신 · 실행 증거 아직 없음", "s1"), ("실행 중", "s1"),
                                 ("정체 · heartbeat 중단", "s1"), ("실패 · heartbeat 중단", "s1")])

    def test_the_timer_leaves_the_audit_in_the_run_summary(self):
        with tempfile.NamedTemporaryFile("r", encoding="utf-8") as summary, \
                mock.patch.object(ar, "GitHub", return_value=self.gh), mock.patch("builtins.print"), \
                mock.patch.dict("os.environ", {"GITHUB_STEP_SUMMARY": summary.name}, clear=True):
            self.assertEqual(ar.main(["--repo", "owner/repo", "sweep"]), 0)
            self.assertIn("| #7 | 등록만 됨 · 수신 기록 없음 | 없음 |", summary.read())


if __name__ == "__main__":
    unittest.main()
