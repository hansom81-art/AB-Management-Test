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


class TimerGitHub(FakeGitHub):
    """What the timer's token sees: git data, but no PRs, neither listed nor by number (run 52353784568)."""
    def __init__(self):
        super().__init__()
        self.heads = {}  # PR number -> how its last commit compares with main

    def call(self, path, method="GET", body=None):
        if path.startswith("pulls/"):
            raise ar.RunError("Resource not accessible by integration")
        if path.startswith("git/ref/pull/"):
            number = int(path.split("/")[3])
            if number not in self.heads:
                raise ar.RunError("Not Found")
            return {"object": {"sha": f"sha{number}"}}
        if path.startswith("compare/main...sha"):
            return {"status": self.heads[int(path.split("sha")[1])]}
        return super().call(path, method, body)


class SuperviseTest(unittest.TestCase):
    def setUp(self):
        self.gh = TimerGitHub()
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

    # First lines as GPT wrote them on #352, #349, #340, #324, #342 and #322. The rest is made up.
    OPINIONS = ("[GPT 독립 검증 / 2026-12-30 18:50 KST]\n합성 PR 병합과 시험 통과를 확인. 추가 세션을 만들지 않음.",
                "[GPT 독립 검증 / 2026-12-30 18시 KST]\n실행 성공을 등록 성공으로 표시하지 말 것. 처리 확대 금지.",
                "[GPT 독립 검증 / 2026-12-29 16:47 KST]\n적용 코드: 00000000\n이번 댓글은 독립 검증이며 새 지시 아님.",
                "GPT 독립 검증 결과 — 2026-12-30 01:53 KST (새 실행 지시 아님)\n① 병합 확인",
                "[GPT 독립 검증 보완 / 12/30 15:06 KST — 새 실행 요청 아님]\n합성 자료만 사용",
                "GPT 독립 검증 (2026-12-29 KST, 재실행 지시 아님): PR merged=true",
                "[GPT 독립 감독 / 12/29 13시] 추가 지시 이후 수신 없음을 확인")
    # Each of these may ask for work, so it stays unread: silence would lose it.
    NOT_OPINIONS = ("GPT 확인: 실제 양방향 수신을 시험", "저장 화면의 순서를 바꿔 주세요", "", None,
                    "GPT 독립 조사 및 사용자 추가 구축 지시: 후보 비교",
                    "GPT 독립 검증 (2026-12-25)\n결함을 확인", "GPT 독립 검증 결과: 저장이 안 됨",
                    "[GPT 독립 검증 및 수정 지시]\n저장 오류", "사용자 요청\n[GPT 독립 검증]",
                    "[GPT 독립 검증 / 12/29]\n[GPT → Claude] 저장 오류 수정",
                    "[GPT 독립 검증 / 12/29]\n> GPT 추가 지시: 저장 오류 수정",
                    "[GPT 독립 검증 / 12/29] 안내를 분기해 주세요. 새 지시 아님",  # as on #302
                    "[GPT 독립 검증 / 12/29]\n두 확인을 분리해 상태를 갱신할 것.",  # as on #302
                    "[GPT 독립 검증 / 12/29]\n가능한 경우에만 확인하라.",  # as on #52
                    "[GPT 독립 검증 / 12/29]\n연결 확인만 남겨야 함.",
                    "GPT 독립 검증 (새 지시 아님)\n저장 오류를 고치세요. 다시 시험하세요")

    def test_only_a_clear_report_of_a_check_is_an_opinion(self):  # regression: #356
        for text in self.OPINIONS:
            self.assertTrue(ask.opinion(text), text)
        for text in (*self.NOT_OPINIONS, "[GPT → Claude] 독립 검증 완료. 남은 결함만 보완", "GPT 추가 지시: 독립 검증", "답변: Q-7-1\n예"):
            self.assertFalse(ask.opinion(text), text)

    def test_an_opinion_after_the_work_is_not_an_undelivered_order(self):  # regression: #356, from #352, #349, #340 and #324
        self.begin()
        self.assertEqual(self.finish([PASS])[0], 0)
        ids = [f"C-{self.write(text, ask.GPT)['id']}" for text in self.OPINIONS]
        row = supervise.audit(self.gh)[0]
        self.assertFalse(row["attention"], row)
        self.assertNotIn("확인 안 된 GPT 글", row["stage"])
        self.assertIn(f"{supervise.VIEWS} {', '.join(ids)}", row["stage"])
        self.assertIn(ids[0], supervise.publish([row], "/dev/null"))  # still shown, so a wrong judgement can be found
        for text in filter(None, self.NOT_OPINIONS):
            note = self.write(text, ask.GPT)
            row = supervise.audit(self.gh)[0]
            self.assertTrue(row["attention"], text)
            self.assertRegex(row["stage"], rf"확인 안 된 GPT 글 [^·]*C-{note['id']}")
            self.write(f"확인: C-{note['id']}", "claude")
        self.assertFalse(supervise.audit(self.gh)[0]["attention"])
        order = self.write("[GPT → Claude] 독립 검증 뒤 남은 결함 수정", ask.GPT)
        self.assertIn(f"확인 안 된 GPT 글 C-{order['id']}", supervise.audit(self.gh)[0]["stage"])

    def test_an_opinion_hides_neither_open_criteria_nor_itself_from_the_session(self):  # #356
        self.begin()
        note = self.write(self.OPINIONS[0], ask.GPT)
        open_ = [PASS, {"criterion": "실제 설치", "result": "left", "next": "설치 확인"}]
        self.assertIn(f"C-{note['id']}", self.finish(open_)[1])  # it may report a defect: read it before ending
        self.write(f"확인: C-{note['id']}", "claude")
        self.assertEqual(self.finish(open_)[0], 0)
        self.write(self.OPINIONS[1], ask.GPT)
        row = supervise.audit(self.gh)[0]
        self.assertEqual((row["attention"], "남은 기준 1개" in row["stage"]), (True, True))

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

    def old_issue(self, number, title="일", body="", **raw):
        self.gh.issues[number] = {**self.gh.issue(number), "title": title, "body": body, "created_at": ago(9000), **raw}

    def past(self, issue, reason, **extra):
        """A stopped run as it was recorded before requests to the user had their own fields."""
        return ar.Ledger(self.gh, issue).create("blocked", run_id=f"session_{issue}", attempt=1, reason=reason, **extra)

    def conclude(self, issue, outcome="verified"):
        made = self.write(f'{supervise.VERDICT}{{"outcome": "{outcome}", "evidence": "{URL}"}} -->', "claude", issue)
        made["updated_at"] = ago(-5)
        return made

    def rows(self):
        return {r["issue"]: r for r in supervise.audit(self.gh)}

    def merge(self, *numbers, status="behind"):
        self.gh.heads.update(dict.fromkeys(numbers, status))

    def test_a_request_that_github_shows_as_done_is_not_asked_again(self):  # regression: #14, #17, #23
        self.old_issue(10, state="closed", state_reason="completed")
        reasons = {14: "사용자 조작 2건 대기: PR #15 병합 승인(감시 활성화), Superpowers 계정 추가(#10). 독립 검증 통과: Actions 실행 1",
                   17: "사용자 결정 3건 대기: PR #15 보완 또는 병합, PR #18 병합, Superpowers 계정 추가(#10)",
                   23: "사용자 승인 대기: PR #24, 이어서 PR #25 병합. 독립 검증 통과: Actions 실행 2"}
        for n, reason in reasons.items():
            self.old_issue(n)
            self.past(n, reason)
        self.merge(15, 18, 24)
        self.merge(25, status="diverged")  # closed or open without a merge
        rows = self.rows()
        self.assertTrue(all(rows[n]["attention"] and rows[n]["stage"].startswith("멈춤") for n in reasons))
        self.merge(25)
        self.assertEqual([self.rows()[n]["attention"] for n in reasons], [True, True, False])  # #10 has no result yet
        self.conclude(10, "hold")
        self.assertTrue(self.rows()[14]["attention"])  # held back is not "added"
        self.conclude(10)
        rows = self.rows()
        self.assertEqual([rows[n]["attention"] for n in reasons], [False] * 3)
        self.assertEqual(rows[17]["stage"], "요청했던 조치는 모두 끝남(PR #15 병합됨, PR #18 병합됨, #10 검증 완료) · 완료 기록 없음")
        with mock.patch.dict("os.environ", {}, clear=True):
            table, again = supervise.publish(list(rows.values())).split("####")
        self.assertNotIn("| #17 |", table)
        self.assertIn("| #17 | 요청했던", again)

    def test_a_request_that_cannot_be_checked_stays(self):
        self.merge(15)
        for reason in ("키 인증은 성공. 무료 등급인지 사용자 확인이 필요해 미실행. PR #15",  # #87
                       "사용자 조작 2건 대기: PR #15 병합, 휴대폰 등록", "PR #15 병합 뒤 휴대폰 확인", "PR #15 검토 결과 대기",
                       "PR #16 병합 승인 대기", "PR #15", "계정 추가(#16)", "", None):
            self.assertIsNone(supervise.met(reason, {15}, set()), reason)

    def test_a_recorded_decision_to_merge_ends_with_the_merge_but_not_the_work(self):  # #205, #225
        self.old_issue(8)
        self.past(8, "쓰기 권한을 새로 주는 PR", needs="결정", action="PR #15 병합 여부 결정")
        self.assertIn("조치 안내 보완 필요", self.rows()[8]["stage"])
        self.merge(15)
        self.assertEqual((self.rows()[8]["stage"], self.rows()[8]["attention"]),
                         ("요청한 조치는 끝남(PR #15 병합됨) · 결과 검증 대기", True))

    def test_a_follow_up_named_only_in_the_title_takes_over(self):  # regression: #87 and #89
        self.old_issue(87)
        self.past(87, "무료 등급인지 사용자 확인이 필요해 응답 생성은 미실행")
        self.assertTrue(self.rows()[87]["attention"])
        self.old_issue(89, title="#87 후속: 응답 시험", state="closed", state_reason="not_planned")
        self.assertTrue(self.rows()[87]["attention"])
        self.old_issue(89, title="#87 후속: 응답 시험")
        rows = self.rows()  # its own run stays stopped: the success belongs to #89
        self.assertEqual((rows[87]["stage"], rows[87]["attention"]), ("이전 세션은 멈춘 채 끝남 · 후속 #89에서 이어짐", False))
        self.assertTrue(rows[89]["attention"])

    def test_a_receipt_from_before_run_records_counts_only_with_evidence(self):  # regression: #16, #19, #26
        self.old_issue(16)
        text = "| 실행 세션 URL | https://claude.ai/code/session_old |"
        self.write(text, ask.GPT, 16)
        self.write("이전 세션 https://claude.ai/code/session_else 참고", "claude", 16)
        self.write(f"{text}\n<!-- work-card:v1 W-16 -->", "claude", 16)
        self.assertEqual((self.rows()[16]["stage"], self.rows()[16]["session"]), ("등록만 됨 · 수신 기록 없음", None))
        for line in (text, "실행 세션: https://claude.ai/code/session_old (소유자만)", "| 세션 ID | `session_old` |"):
            made = self.write(f"## 결과\n{line}", "claude", 16)
            row = self.rows()[16]
            self.assertEqual((row["stage"], row["session"], row["attention"]),
                             ("세션 수신 확인 · 실행 기록과 결론 없음", "session_old", True), line)
            self.gh.comments = [c for c in self.gh.comments if c["id"] != made["id"]]
        self.write(text, "claude", 16)
        self.conclude(16)
        row = self.rows()[16]
        self.assertEqual((row["stage"], row["session"], row["attention"]), ("결론 기록됨 · 검증 완료", "session_old", False))

    def test_a_conclusion_hides_neither_open_criteria_nor_a_new_run(self):
        self.begin()
        self.finish([PASS, {"criterion": "휴대폰", "result": "left", "next": "사용자가 등록"}])
        self.conclude(7)
        self.assertEqual(self.rows()[7]["stage"], "세션 완료 · 남은 기준 1개")
        self.old_issue(8)
        self.conclude(8)["updated_at"] = ago(60)
        ar.Ledger(self.gh, 8).create("queued")
        self.assertEqual(self.rows()[8]["stage"], "시작 대기 · 아직 수신 안 됨")


if __name__ == "__main__":
    unittest.main()
