"""Synthetic questions and answers. No request leaves this machine."""
import pathlib
import re
import sys
import unittest
from unittest import mock

sys.path.insert(0, str(pathlib.Path(__file__).parents[1] / "scripts" / "agent-run"))
sys.path.insert(0, str(pathlib.Path(__file__).parent))
import agent_run as ar  # noqa: E402
import ask  # noqa: E402
import supervise  # noqa: E402
from test_agent_run import TASK, FakeGitHub, ago  # noqa: E402

FACT = "이 키의 프로젝트가 무료 등급입니까?"  # the question of #87


class AskTest(unittest.TestCase):
    def setUp(self):
        self.gh = FakeGitHub()
        self.led, self.box = ar.Ledger(self.gh, 7), ask.Mailbox(self.gh, 7)
        gate = mock.patch("supervise.gate", side_effect=lambda ledger, run, state, criteria=None: criteria)
        gate.start()  # test_supervise.py covers it
        self.addCleanup(gate.stop)

    def claim(self, run="s1"):
        return ar.claim(self.led, run, "github:issues.opened")

    def put(self, issue=7, question=FACT, **more):
        return ask.ask(self.gh, issue, question, "#85 기록에 없음", **more)

    def reply(self, text, app=ask.GPT, login="owner", issue=7):
        self.gh.login = login
        made = self.gh.call(f"issues/{issue}/comments", "POST", {"body": text})
        self.gh.login = "owner"
        made["performed_via_github_app"] = app and {"slug": app}
        return made

    def block(self, q, run="s1"):
        ar.finish(self.led, run, "blocked", reason="확인 필요", question=q["id"])

    def shift(self, q, field, seconds):
        q = self.box.get(q["id"])
        q[field] = ago(seconds)
        self.box.save(q)

    def states(self):
        return [r["state"] for r in self.led.records()]

    def test_round_trip_restarts_once_with_the_answer(self):
        self.claim()
        q = self.put()
        self.block(q)
        self.assertEqual(ask.settle(self.gh), [])  # no answer yet: it stays blocked
        self.reply(f"확인: {q['id']}")
        ask.settle(self.gh)
        self.assertEqual(self.box.get(q["id"])["state"], "acked")
        self.reply(f"**답변: {q['id']}**\n무료 등급입니다.")
        self.assertEqual(len(ask.settle(self.gh)), 1)
        self.assertEqual(self.states(), ["blocked", "queued"])
        self.assertEqual(ask.settle(self.gh), [])  # at most once
        starts = []
        ar.sweep(self.gh, only=7, start=lambda repo, n: starts.append(n) or ("cse_s2", None))
        self.assertEqual(starts, [7])
        self.assertEqual(self.claim("session_s2")["attempt"], 2)
        shown = ask.answer(self.gh, self.box.get(q["id"]))
        self.assertIn("무료 등급입니다", shown["answer"])
        self.assertEqual(shown["answer_from"], "GPT")

    def test_a_new_issue_shows_gpt_what_still_waits_elsewhere(self):  # regression: #167, 4 issues registered past it
        waits, done = self.put(issue=8), self.put(issue=9, question="다른 사실은 무엇입니까?")
        self.reply(f"답변: {done['id']}\n예", issue=9)
        self.reply("[GPT → Claude] 결과 확인", issue=8)
        self.assertEqual(self.claim()["asks"], [waits["id"]])
        self.assertIn(f"| GPT가 먼저 답할 질문 | {waits['id']} (#8) |", self.gh.comments[-1]["body"])

    def test_waiting_questions_never_stop_a_claim(self):
        with mock.patch.object(ask, "open_elsewhere", side_effect=ar.RunError("GitHub")):
            self.assertNotIn("asks", self.claim())

    def test_an_order_without_a_question_number_restarts_once(self):  # regression: #106
        self.claim()
        q = self.put()
        order = "[GPT → Claude] 추가 요구"
        early = self.reply(order)
        early["created_at"] = ago(60)
        with self.assertRaisesRegex(ar.RunError, "처리하지 않은"):  # #201: it would never be delivered again
            self.block(q)
        self.reply(f"확인: C-{early['id']}", app="claude")
        self.block(q)
        self.reply(order, app="claude")["created_at"] = ago(-5)
        self.reply(f"메모 {order}")["created_at"] = ago(-5)
        self.assertEqual(ask.settle(self.gh), [])
        for _ in range(2):
            self.reply(order)["created_at"] = ago(-5)
        self.assertEqual(ask.settle(self.gh), ["#7: C-7, C-8 전달을 위해 작업 재개 요청"])
        self.assertEqual((ask.settle(self.gh), self.states()), ([], ["blocked", "queued"]))
        self.assertEqual(self.box.get(q["id"])["state"], "open")  # an order is not an answer

    def test_an_order_does_not_restart_other_work(self):
        self.claim()
        ar.finish(self.led, "s1", "blocked", reason="x", needs="로그인", action="로그인한다", **TASK)
        order = self.late("[GPT → Claude] 계속")
        self.assertEqual(ask.settle(self.gh), [f"#7: C-{order['id']} 전달 불가 (사용자 조치 대기)"])  # only the user can unblock this
        self.assertEqual((ask.settle(self.gh), self.states()), ([], ["blocked"]))
        self.led.create("blocked", run_id="s2", attempt=2, waits="Q-7-1")
        self.led.create("blocked", run_id="s3", attempt=3, waits="Q-7-1")
        self.reply("[GPT → Claude] 계속")["created_at"] = ago(-5)
        sent = ask.settle(self.gh)  # attempts are used up: GPT is told once, nothing starts
        self.assertIn("시도 횟수 소진", sent[0])
        self.assertIn("후속: #7", self.gh.comments[-1]["body"])
        self.assertEqual((ask.settle(self.gh), self.states()), ([], ["blocked"] * 3))

    def test_orders_to_work_that_waits_for_the_user_are_not_lost(self):  # regression: #302 and #265 stayed silent
        self.claim()
        ar.finish(self.led, "s1", "blocked", reason="x", needs="권한", action="허용한다", **TASK)
        self.late("[GPT 독립 감독] 추가 지시 이후 수신 없음")  # about an order, not one
        self.assertEqual(ask.settle(self.gh), [])
        first = self.late("GPT 추가 지시 (사용자): 별도로 할 수 있는 일")  # without the agreed first line, as on #302
        second = self.late("[GPT → Claude] 화면 보완")
        self.assertEqual(len(ask.settle(self.gh)), 1)
        said = self.gh.comments[-1]["body"]
        for part in (f"C-{first['id']}", f"C-{second['id']}", "허용한다", "후속: #7"):
            self.assertIn(part, said)
        third = self.late("[GPT → Claude] 하나 더")
        ask.settle(self.gh)
        self.assertIn(f"전달하지 못한 지시: C-{third['id']}. ", self.gh.comments[-1]["body"])  # only what was not said yet
        count = len(self.gh.comments)
        self.assertEqual((ask.settle(self.gh), len(self.gh.comments)), ([], count))
        rec = self.led.attempts()[-1]
        self.assertEqual((self.states(), rec["needs"], rec["action"]), (["blocked"], "권한", "허용한다"))  # the user's step stays

    def test_an_order_wakes_the_watcher_at_once(self):  # regression: #281 got its order 50 minutes later, from the timer
        flow = (pathlib.Path(__file__).parents[1] / ".github/workflows/agent-run-watch.yml").read_text(encoding="utf-8")
        starts = re.findall(r"startsWith\(github\.event\.comment\.body, '([^']+)'\)", flow)
        self.assertEqual(len(starts), 2)
        for text in starts:
            self.assertTrue(ask.ORDER.match(text), text)

    def test_an_order_carried_by_a_follow_up_is_not_reported(self):  # #334 took over the orders of #264 and #265
        self.claim()
        ar.finish(self.led, "s1", "blocked", reason="x", needs="권한", action="허용한다", **TASK)
        order = self.late("[GPT → Claude] 화면 보완")
        self.gh.issues[8] = {**self.gh.issue(8), "body": f"후속: #7\nC-{order['id']} 통합"}
        self.assertEqual(ask.settle(self.gh), [])

    def test_a_late_answer_replaces_a_request_to_the_user(self):  # regression: #169, the user was still asked
        self.claim()
        q = self.put(fallback="합성 자료로 확인")
        self.block(q)
        self.shift(q, "due_at", 60)
        self.assertEqual(len(ask.settle(self.gh)), 1)  # restarts once with the fallback
        self.claim("s2")
        ar.finish(self.led, "s2", "blocked", reason="x", needs="권한", action="허용한다", **TASK)
        self.late(f"답변: {q['id']}\n저장했습니다")
        self.assertEqual(ask.settle(self.gh), [f"#7: {q['id']} 전달을 위해 작업 재개 요청"])
        self.assertEqual(ask.settle(self.gh), [])
        self.assertEqual(self.claim("s3")["late"], [q["id"]])

    def done(self, run="s1"):
        note = self.gh.call("issues/7/comments", "POST", {"body": "결과"})
        ar.finish(self.led, run, "succeeded", comment=note["id"])

    def late(self, text, app=ask.GPT):
        made = self.reply(text, app)
        made["created_at"] = ago(-5)
        return made

    def test_a_late_order_opens_finished_work_once(self):  # regression: #96
        self.claim()
        self.done()
        self.late("[GPT → Claude] 추가 요구", app="claude")
        note = self.late("## GPT 독립 검증\n확인함")  # neither an order nor an answer
        self.assertEqual(ask.settle(self.gh), [])
        with self.assertRaisesRegex(ar.RunError, "이미 완료"):
            self.claim("s2")
        order = self.late("[GPT → Claude] 추가 요구")
        self.assertEqual(ask.settle(self.gh), [f"#7: C-{order['id']} 전달을 위해 작업 재개 요청"])
        self.assertEqual(ask.settle(self.gh), [])
        note["created_at"] = ago(60)
        got = self.claim("s2")
        self.assertEqual((got["attempt"], got["late"]), (2, [f"C-{order['id']}"]))
        with self.assertRaisesRegex(ar.RunError, "다른 세션"):
            self.claim("s3")
        with self.assertRaisesRegex(ar.RunError, f"C-{order['id']}"):  # cannot be skipped silently
            self.done("s2")
        self.reply(f"결과\n답변: C-{order['id']}", app="claude")
        self.done("s2")
        self.assertEqual(ask.settle(self.gh), [])
        with self.assertRaisesRegex(ar.RunError, "이미 완료"):
            self.claim("s3")

    def test_two_sessions_cannot_both_take_a_late_order(self):
        self.claim()
        self.done()
        self.late("[GPT → Claude] 추가 요구")
        ask.settle(self.gh)
        self.gh.before_post = lambda: self.claim("rival")
        with self.assertRaisesRegex(ar.RunError, "먼저 선점"):
            self.claim("s2")
        self.assertEqual([r["run_id"] for r in self.led.attempts()], ["s1", "rival"])

    def test_a_late_answer_opens_finished_work_once(self):  # regression: #108
        for taken in (False, True):  # True: the fallback had already restarted the work
            with self.subTest(taken=taken):
                self.setUp()
                self.claim()
                q = self.put(fallback="대안")
                run = "s1"
                if taken:
                    self.block(q)
                    self.shift(q, "due_at", 5)
                    ask.settle(self.gh)
                    self.claim(run := "s2")
                self.done(run)
                self.late(f"답변: {q['id']}\n늦은 답")
                self.assertEqual(ask.settle(self.gh), [f"#7: {q['id']} 전달을 위해 작업 재개 요청"])
                self.assertEqual(ask.settle(self.gh), [])
                self.assertEqual(self.claim("s9")["late"], [q["id"]])
                with self.assertRaisesRegex(ar.RunError, q["id"]):  # not without reading it
                    self.done("s9")
                ask.wait(self.box, q["id"], "s9", 0)
                self.done("s9")
                self.assertEqual(ask.settle(self.gh), [])

    def test_work_opened_again_can_still_ask_and_wait(self):
        self.claim()
        self.done()
        order = self.late("[GPT → Claude] 추가 요구")
        ask.settle(self.gh)
        self.claim("s2")
        q = self.put()
        self.reply(f"확인: C-{order['id']}", app="claude")
        self.block(q, "s2")
        self.reply(f"답변: {q['id']}\n예")
        self.assertEqual(ask.settle(self.gh), [f"{q['id']}: 작업 재개 요청"])
        self.assertEqual(self.claim("s3")["late"], [f"C-{order['id']}"])

    def test_an_order_that_a_follow_up_names_is_not_repeated(self):  # #114 took over the order of #96
        self.claim()
        self.done()
        order = self.late("[GPT → Claude] 추가 요구")
        self.gh.issues[8] = {**self.gh.issue(8), "body": f"후속: #7\nC-{order['id']}을 처리한다"}
        self.assertEqual(ask.settle(self.gh), [])
        self.gh.issues[8]["body"] = "후속: #7\n다른 일"
        self.assertEqual(len(ask.settle(self.gh)), 1)

    def test_an_answer_that_arrived_during_the_work_must_be_read(self):
        self.claim()
        q = self.put()
        self.reply(f"답변: {q['id']}\n예")
        with self.assertRaisesRegex(ar.RunError, q["id"]):
            self.done()
        ask.wait(self.box, q["id"], "s1", 0)
        self.done()

    def test_a_live_session_reads_the_answer_itself(self):
        self.claim()
        q = self.put()
        self.assertEqual(ask.wait(self.box, q["id"], "s1", 0)["state"], "open")
        self.reply(f"답변: {q['id']}\n예")
        self.assertEqual(ask.settle(self.gh), [])
        got = ask.wait(self.box, q["id"], "s1", 0)
        self.assertEqual((got["state"], got["taken"]), ("answered", "s1"))
        ar.finish(self.led, "s1", "blocked", reason="x", needs="로그인", action="로그인한다", **TASK)
        self.assertEqual(ask.settle(self.gh), [])  # it was read, so nothing restarts

    def test_waiting_stops_for_an_order_without_a_question_number(self):  # regression: #141
        self.claim()
        q = self.put()
        order = self.reply("[GPT → Claude] 상세 브리핑")
        with mock.patch.object(ask.time, "sleep", side_effect=AssertionError("kept waiting")):
            got = ask.wait(self.box, q["id"], "s1", 540)
        self.assertEqual((got["state"], got["orders"]), ("open", [f"C-{order['id']}"]))
        self.reply(f"확인: C-{order['id']}", app="claude")
        self.assertNotIn("orders", ask.wait(self.box, q["id"], "s1", 0))
        self.reply(f"답변: {q['id']}\n예")
        late = self.reply("[GPT → Claude] 또 다른 요구")
        got = ask.wait(self.box, q["id"], "s1", 0)
        self.assertEqual((got["state"], got["orders"]), ("answered", [f"C-{late['id']}"]))

    def test_only_gpt_or_the_user_can_answer(self):
        self.claim()
        q = self.put()
        for text, more in ((f"답변: {q['id']}", {"app": "claude"}),
                           (f"답변: {q['id']}", {"login": "stranger"}),
                           (f"답변: {q['id']}", {"app": "other-app"}),
                           ("답변: Q-7-9", {}), (f"인용 답변: {q['id']}", {})):
            self.reply(text, **more)
            self.assertEqual(self.box.get(q["id"])["state"], "open", (text, more))
        self.reply(f"답변: {q['id']}입니다", app=None)
        self.assertEqual(self.box.get(q["id"])["answer_from"], "사용자")

    def test_the_same_fact_is_asked_once(self):  # regression: #85, #87 and #89
        self.claim()
        q = self.put(key="gemini 무료 등급")
        self.assertTrue(self.put()["reused"])
        self.gh.issues[8] = self.gh.issue(8)
        other = self.put(issue=8, question="결제 등급이 Free입니까?", key="Gemini 무료등급")
        self.assertEqual(other["id"], "Q-8-1")  # still open elsewhere: this issue needs its own answer
        self.reply(f"답변: {q['id']}\n무료 등급")
        self.gh.issues[9] = self.gh.issue(9)
        again = self.put(issue=9, question="무료가 맞습니까?", key="gemini-무료-등급")
        self.assertEqual((again["id"], again["state"]), (q["id"], "answered"))

    def test_the_user_is_asked_only_for_named_reasons(self):
        self.claim()
        bad = [{}, {"needs": "권한"}, {"needs": "권한", "action": "켠다", "question": "Q-7-1"},
               {"needs": "권한", "action": "켠다"},  # no evidence that an AI cannot do it (#199)
               {"needs": "권한", "action": "켠다", **TASK, "tried": ""}, {"needs": "권한", "action": "켠다", **TASK, "purpose": None},
               {"needs": "권한", "action": "무엇을 켜나요?", **TASK}, {"needs": "권한", "action": "가" * 41, **TASK},
               {"needs": "권한", "action": "켠다", **TASK, "link": "https://example.com/"},
               {"needs": "비용", "action": "무료 등급 확인", **TASK}]  # what #87 did
        for more in bad:
            with self.assertRaises(ar.RunError, msg=more):
                ar.finish(self.led, "s1", "blocked", reason="x", **more)
        q = self.put()
        with self.assertRaises(ar.RunError):
            ar.finish(self.led, "s1", "blocked", reason="x", **bad[-1])
        self.reply(f"불가: {q['id']}\n근거가 없습니다.")
        ar.finish(self.led, "s1", "blocked", reason="x", **bad[-1])
        self.assertEqual(self.led.attempts()[0]["needs"], "비용")
        supervise.accept_skill(self.led, "s1", supervise.skill_facts(supervise.SKILL.read_text(encoding="utf-8"))[0])
        ar.run_command(self.led, "s1", "재개", ["true"], 5, 0, "/dev/null")
        ar.finish(self.led, "s1", "failed", reason="y")
        self.assertIsNone(self.led.attempts()[0]["needs"])

    def test_a_follow_up_does_not_ask_gpt_again_for_the_same_decision(self):  # regression: #225
        need = {"needs": "결정", "action": "PR 병합 여부 결정", **TASK}
        self.claim()
        q = self.put()
        self.gh.issues[9] = {**self.gh.issue(9), "body": "후속: #7"}
        after = ar.Ledger(self.gh, 9)
        ar.claim(after, "s2", "github:issues.opened")

        def refused(**more):
            with self.assertRaises(ar.RunError):
                ar.finish(after, "s2", "blocked", reason="x", **{**need, **more})
        refused()  # GPT has not answered on #7
        self.reply(f"불가: {q['id']}")
        refused()  # #7 does not wait for the user
        ar.finish(self.led, "s1", "blocked", reason="x", **need)
        refused(needs="비용")
        refused(link=TASK["link"] + "0")  # another decision
        ar.finish(after, "s2", "blocked", reason="x", **need)
        self.assertEqual(after.attempts()[-1]["needs"], "결정")

    def test_no_answer(self):
        self.claim()
        q = self.put()
        self.block(q)
        self.shift(q, "due_at", 5)
        self.assertEqual((len(ask.settle(self.gh)), self.states()), (1, ["blocked", "queued"]))  # #201: silence restarts once
        self.assertEqual(ask.settle(self.gh), [])
        self.assertEqual(self.box.get(q["id"])["state"], "expired")

    def test_no_answer_does_not_restart_work_that_waits_for_something_else(self):
        self.claim()
        q = self.put()
        ar.finish(self.led, "s1", "blocked", reason="x", needs="로그인", action="로그인한다", **TASK)
        self.shift(q, "due_at", 5)
        self.assertEqual((ask.settle(self.gh), self.states()), ([], ["blocked"]))
        self.assertEqual(ask.open_elsewhere(self.gh, 8), [q["id"]])  # GPT is still shown the question
        self.reply(f"답변: {q['id']}\n늦었습니다")
        self.assertEqual(len(ask.settle(self.gh)), 1)
        self.assertEqual(ask.open_elsewhere(self.gh, 8), [])

    def test_no_answer_with_a_fallback_restarts(self):
        self.claim()
        q = self.put(fallback="토큰 계산만 한다")
        self.block(q)
        self.shift(q, "due_at", 5)
        self.assertEqual(len(ask.settle(self.gh)), 1)
        self.assertEqual(self.states(), ["blocked", "queued"])

    def test_a_dead_session_is_recovered_through_gpt(self):
        self.claim()
        rec = self.led.attempts()[0]
        rec["heartbeat_at"] = ago(ar.STALE_LIMIT + 5)
        self.led.save(rec)
        ar.sweep(self.gh)
        self.assertNotIn("claude.ai/code/routines", self.gh.comments[-1]["body"])
        self.assertEqual(ask.settle(self.gh), ["Q-7-1: 실패를 GPT에게 전달"])
        self.assertEqual(ask.settle(self.gh), [])
        self.assertTrue(self.box.get("Q-7-1")["fallback"])  # a lost container may simply start again

    def test_loops_are_bounded(self):
        for n in range(1, 9):
            try:
                self.claim(f"s{n}")
            except ar.RunError:
                break
            ar.finish(self.led, f"s{n}", "failed", reason="같은 오류")
            for line in ask.settle(self.gh):
                self.reply(f"답변: {line.split(':')[0]}\n다시")
            ask.settle(self.gh)
        self.assertEqual(len(self.led.attempts()), ar.MAX_ATTEMPTS)
        self.assertNotIn("반복", self.box.get("Q-7-1")["tried"])
        self.assertIn("다른 방법이 필요함", self.box.get("Q-7-2")["tried"])
        self.assertLessEqual(len(self.box.questions()), ask.MAX_QUESTIONS)
        self.assertNotIn("queued", self.states()[-1:])
        self.assertEqual(ask.settle(self.gh), [])

    def two_answers_for_one_session(self):
        """#214: both answers came while nobody worked, and one session handled both."""
        self.claim()
        first, second = self.put(), self.put(question="검수 답을 저장했습니까?")
        self.block(first)
        for q in (first, second):
            self.reply(f"답변: {q['id']}\n예")
            self.box.questions()
            self.shift(q, "answered_at", 60)
        self.assertEqual(ask.settle(self.gh), [f"{first['id']}: 작업 재개 요청"])
        self.claim("s2")
        return second

    def test_an_answer_the_last_session_had_does_not_restart_the_work(self):  # regression: #214
        second = self.two_answers_for_one_session()
        ar.finish(self.led, "s2", "blocked", reason="x", needs="권한", action="허용한다", **TASK)
        self.assertEqual((ask.settle(self.gh), self.states()), ([], ["blocked", "queued", "blocked"]))
        self.assertEqual(self.box.get(second["id"])["taken"], "s2")

    def test_an_answer_a_lost_session_had_still_restarts_the_work(self):
        second = self.two_answers_for_one_session()
        ar.finish(self.led, "s2", "failed", reason="heartbeat 중단")
        self.assertEqual(ask.settle(self.gh), [f"{second['id']}: 작업 재개 요청"])

    def test_an_answer_after_the_last_attempt_keeps_the_request_to_the_user(self):  # regression: #214
        for run, n in (("s1", 1), ("s2", 2), ("s3", 3)):
            self.led.create("blocked", run_id=run, attempt=n, needs="권한", action="허용한다", reason="x", **TASK)
        q = self.put()
        self.late(f"답변: {q['id']}\n저장함")
        self.assertIn("시도 횟수 소진", ask.settle(self.gh)[0])
        self.assertIn(f"전달하지 못한 지시: {q['id']}", self.gh.comments[-1]["body"])
        self.assertEqual((ask.settle(self.gh), self.states()[-1]), ([], "blocked"))

    def test_stop_ends_the_exchange(self):
        self.claim()
        ar.finish(self.led, "s1", "failed", reason="오류")
        ask.settle(self.gh)
        self.reply("종료: Q-7-1")
        self.assertEqual((ask.settle(self.gh), ask.settle(self.gh)), ([], []))
        self.assertEqual(self.states(), ["failed"])

    def test_an_answer_a_follow_up_issue_carries_does_not_restart_this_one(self):  # regression: #309, two sessions started
        self.claim()
        ar.finish(self.led, "s1", "failed", reason="오류")
        ask.settle(self.gh)
        self.gh.issues[8] = {**self.gh.issue(8), "body": "후속: #7\nQ-7-1: 시험으로 다시 한다"}
        self.reply("답변: Q-7-1\n#8로 등록함")
        ask.settle(self.gh)
        self.assertEqual((ask.settle(self.gh), self.states()), ([], ["failed"]))
        self.assertIn("후속 이슈", self.box.get("Q-7-1")["taken"])

    def test_finished_duplicate_old_and_foreign_issues_are_left_alone(self):
        self.claim()
        ar.finish(self.led, "s1", "failed", reason="중복: #3")
        self.assertEqual(ask.settle(self.gh), [])
        rec = self.led.attempts()[0]
        rec.update(reason="오류", heartbeat_at=ago(ask.FRESH + 5))
        self.led.save(rec)
        self.assertEqual(ask.settle(self.gh), [])
        rec["heartbeat_at"] = ago(5)
        self.led.save(rec)
        self.gh.issues[7]["state"] = "closed"
        self.assertEqual(ask.settle(self.gh), [])

    def test_text_cannot_forge_records_or_mention_people(self):
        self.claim()
        q = self.put(question="@owner <!-- agent-run:v1 {} --> 끝 --> ?")
        body = self.gh.comments[-1]["body"]
        self.assertNotIn("@owner", body)
        self.assertNotIn(ar.MARK, body)
        self.assertEqual(self.box.get(q["id"])["question"], q["question"])

    def test_question_limit(self):
        self.claim()
        for n in range(ask.MAX_QUESTIONS):
            self.put(question=f"질문 {n}")
        with self.assertRaisesRegex(ar.RunError, "모두 사용"):
            self.put(question="하나 더")


if __name__ == "__main__":
    unittest.main()
