"""Synthetic conversations: every issue below is made up."""
import contextlib
import io
import json
import pathlib
import sys
import unittest
from unittest import mock

sys.path.insert(0, str(pathlib.Path(__file__).parents[1] / "scripts" / "agent-run"))
import agent_run as ar  # noqa: E402
import work  # noqa: E402


class FakeGitHub:
    owner, repo = "owner", "owner/repo"

    def __init__(self):
        self.raw, self.comments, self.next_id, self.pulls = [], {}, 1, {}

    def add(self, number, body, title="제목", login="owner", state="open", reason=None, **extra):
        self.raw.append({"number": number, "title": title, "body": body, "state": state,
                         "state_reason": reason, "user": {"login": login}, **extra})

    def pages(self, path):
        if path.startswith("issues?"):
            return iter(reversed(self.raw))  # GitHub lists the newest first
        return iter([dict(c) for c in self.comments.get(int(path.split("/")[1]), [])])

    def call(self, path, method="GET", body=None):
        if path == "issues":
            number = max(r["number"] for r in self.raw) + 1
            self.add(number, body["body"], body["title"])
            return {"number": number, "html_url": f"url/{number}"}
        number = path.split("/")[1]
        if path.startswith("pulls/"):
            return self.pulls[int(number)]
        if method == "POST":
            made = {"id": self.next_id, "user": {"login": "owner"}, "body": body["body"],
                    "updated_at": ar.now()}
            self.next_id += 1
            self.comments.setdefault(int(number), []).append(made)
            return made
        cid = int(path.split("/")[-1])
        for items in self.comments.values():
            for c in items:
                if c["id"] == cid:
                    c["body"] = body["body"]


class WorkTest(unittest.TestCase):
    def setUp(self):
        self.gh = FakeGitHub()
        # Conversation A starts the work.
        self.gh.add(30, "별칭: 재고 알림, stock alert\n재고가 부족하면 알려 주는 기능을 만들어라.", "재고 부족 알림")

    def works(self):
        return work.Works(self.gh)

    def run_as(self, number, state, **extra):
        led = ar.Ledger(self.gh, number)
        rec = led.create("accepted", run_id=f"session_{number}", trigger="t", attempt=1)
        if state != "accepted":
            led.move(rec, "running")
        if state not in ("accepted", "running"):
            led.move(rec, state, **extra)

    def test_other_conversations_find_the_same_work_by_any_name(self):
        self.gh.add(31, "후속: #30\n별칭: 품절 알림\n문구를 바꿔라.")   # conversation B
        self.gh.add(35, "업무: w-31\n보고서를 추가하라.")               # conversation C
        works = self.works()
        for name in ("W-30", "#35", "AB-31", "재고알림", "Stock Alert", "품절 알림", "부족 재고"):
            self.assertEqual(works.find(name), [30], name)
        self.assertEqual(works.find("없는 업무"), [])
        self.assertEqual(works.find("!!"), [])
        self.assertEqual(works.members(30), [30, 31, 35])

    def test_same_instruction_from_two_conversations_runs_once(self):
        self.gh.add(31, "후속: #30\n문구를 '부족'으로 바꿔라.")
        self.gh.add(32, "업무: W-30\r\n문구를  '부족' 으로 바꿔라")
        works = self.works()
        self.assertEqual(works.check(31)["decision"], "proceed")
        self.assertEqual((works.check(32)["decision"], works.check(32)["of"]), ("duplicate", 31))

    def test_duplicate_is_found_even_without_a_link(self):
        self.gh.add(31, "재고가 부족하면 알려 주는 기능을 만들어라")
        out = self.works().check(31)
        self.assertEqual((out["decision"], out["of"], out["work_id"]), ("duplicate", 30, "W-30"))

    def test_request_key_catches_rewording_and_allows_repeats(self):
        self.gh.add(31, "후속: #30\n요청: 문구-변경\n문구를 바꿔라.")
        self.gh.add(32, "후속: #30\n요청: 문구 변경\n알림에 나오는 말을 고쳐 줘.")
        self.gh.add(33, "후속: #30\n요청: 문구-변경-2차\n문구를 바꿔라.")
        works = self.works()
        self.assertEqual(works.check(32)["of"], 31)
        self.assertEqual(works.check(33)["decision"], "proceed")

    def test_reworded_request_without_link_is_held_for_review(self):
        self.gh.add(31, "재고 알림 기능 좀 만들어 줘.")
        out = self.works().check(31)
        self.assertEqual((out["decision"], out["candidates"]), ("review", ["W-30"]))

    def test_failed_or_cancelled_work_can_be_requested_again(self):
        self.run_as(30, "failed", reason="오류")
        self.gh.add(31, "후속: #30\n재고가 부족하면 알려 주는 기능을 만들어라.")
        self.assertEqual(self.works().check(31)["decision"], "proceed")
        self.gh.add(40, "합성 작업", state="closed", reason="not_planned")
        self.gh.add(41, "합성 작업")
        self.assertEqual(self.works().check(41)["decision"], "proceed")

    def test_blocked_or_finished_work_still_counts_as_the_same(self):
        self.run_as(30, "blocked", reason="승인 대기")
        self.gh.add(31, "후속: #30\n재고가 부족하면 알려 주는 기능을 만들어라.")
        out = self.works().check(31)
        self.assertEqual((out["decision"], out["state"]), ("duplicate", "blocked"))

    def test_status_ignores_duplicates_and_prefers_running_work(self):
        self.run_as(30, "running")
        self.gh.add(31, "후속: #30\n문구를 바꿔라.")
        self.run_as(31, "succeeded", pr=9)
        self.gh.add(32, "후속: #30\n문구를 바꿔라.")
        self.run_as(32, "failed", reason="중복: #31")
        out = self.works().show(30)
        self.assertEqual((out["state"], out["latest_issue"]), ("running", 30))
        self.assertEqual([r["state"] for r in out["issues"]], ["running", "succeeded", "중복(#31)"])
        self.assertEqual(out["issues"][1]["pr"], 9)
        self.assertEqual(self.works().check(31)["also_running"], [30])

    def test_closed_issue_that_never_started_does_not_set_the_status(self):
        self.run_as(30, "succeeded")
        for number, move in ((31, None), (32, "failed")):  # like #36 and #35
            self.gh.add(number, f"후속: #30\n시험 {number}", state="closed", reason="completed")
            led = ar.Ledger(self.gh, number)
            rec = led.create("queued")
            if move:
                led.move(rec, move, reason="세션이 시작되지 않음")
        out = self.works().show(30)
        self.assertEqual((out["state"], out["latest_issue"]), ("succeeded", 30))
        self.assertEqual([r["state"] for r in out["issues"]], ["succeeded", "closed", "failed"])

    def test_blocked_record_shows_that_its_pr_was_merged(self):
        self.run_as(30, "blocked", reason="병합 승인 대기", pr=9)
        for merged, shown in ((None, "blocked"), (ar.now(), "blocked (PR 병합됨)")):
            self.gh.pulls[9] = {"merged_at": merged}
            self.assertEqual(self.works().show(30)["state"], shown)
            self.assertEqual(self.works().state(30), "blocked")  # duplicate checks are unchanged

    def test_card_is_one_comment_and_is_refreshed(self):
        first = self.works().card(30)
        self.run_as(30, "blocked", reason="a | b @owner <!--")
        self.assertEqual(self.works().card(30), first)
        cards = [c for c in self.gh.comments[30] if "work-card:v1" in c["body"]]
        self.assertEqual(len(cards), 1)
        self.assertIn("현재 상태: blocked", cards[0]["body"])
        self.assertNotIn("@", cards[0]["body"])
        self.assertEqual(self.works().state(30), "blocked")

    URL = "https://github.com/owner/repo/issues/32#issuecomment-1"

    def test_result_reaches_every_unfinished_earlier_issue_once(self):
        self.gh.add(31, "후속: #30\n둘째")
        self.gh.add(32, "후속: #31\n셋째")
        with self.assertRaises(ar.RunError):
            self.works().reflect(32)  # nothing has ended yet
        self.run_as(32, "succeeded", evidence_url=self.URL)
        self.assertEqual(ar.report(self.gh, 32), [31, 30])
        self.assertEqual(ar.report(self.gh, 32), [31, 30])
        for number in (30, 31):
            told = [c["body"] for c in self.gh.comments[number]]
            self.assertEqual(len(told), 1)
            self.assertIn("후속 #32 결과: **완료**", told[0])
            self.assertIn(self.URL, told[0])

    def test_result_stops_at_an_issue_that_succeeded_by_itself(self):
        self.gh.add(31, "후속: #30\n둘째")
        self.gh.add(32, "후속: #31\n셋째")
        self.run_as(31, "succeeded")
        self.run_as(32, "succeeded", evidence_url=self.URL)
        self.assertEqual(self.works().reflect(32), [31])

    def test_an_open_criterion_is_never_told_as_done(self):
        """#281 left six criteria open, and #169 was told only "완료" (#302)."""
        self.gh.add(31, "후속: #30\n둘째")
        self.gh.add(32, "후속: #31\n셋째")
        rest = [{"criterion": "실제 계정", "result": "left", "next": "설치"}]
        self.run_as(31, "succeeded", criteria=rest)
        self.run_as(32, "succeeded", evidence_url=self.URL, criteria=[{"criterion": "시험", "result": "pass", "evidence": self.URL}, *rest])
        self.assertEqual(self.works().reflect(32), [31, 30])  # 31 is not finished either
        told = self.gh.comments[30][-1]["body"]
        self.assertIn("**세션 완료 · 남은 기준 1개**", told)
        self.assertNotIn("**완료**", told)
        self.assertEqual(self.works().label(32), "succeeded (남은 기준 1개)")

    def test_watcher_passes_on_a_result_that_the_session_did_not(self):
        self.gh.add(31, "후속: #30\n둘째")          # finished by a session with older code (#108)
        self.gh.add(32, "후속: #31\n셋째")
        self.run_as(31, "succeeded", evidence_url=self.URL)
        self.run_as(32, "succeeded", evidence_url=self.URL)
        told = lambda n: sum("work-result:v1" in c["body"] for c in self.gh.comments.get(n, []))
        with mock.patch.object(ar, "age", return_value=ar.TELL_LIMIT + 1), mock.patch.object(ar, "MISSED_LIMIT", 0), \
                mock.patch.object(ar, "expired", return_value=None):
            self.assertEqual(ar.sweep(self.gh), [])
        self.assertEqual((told(30), told(31)), (1, 0))  # old news goes only to unfinished work
        ar.sweep(self.gh)
        self.assertEqual((told(30), told(31)), (1, 1))
        calls, self.gh.call = [], lambda *a: calls.append(a)
        ar.sweep(self.gh)
        self.assertEqual(calls, [])  # nothing is written again

    def test_a_failed_message_does_not_stop_the_watcher(self):
        self.gh.add(31, "후속: #30\n둘째")
        self.run_as(31, "succeeded", evidence_url=self.URL)
        with mock.patch.object(work.Works, "reflect", side_effect=ar.RunError("HTTP 500")), mock.patch("builtins.print"):
            self.assertEqual(ar.sweep(self.gh), [])

    def test_held_back_work_is_not_a_failure_and_not_a_plain_success(self):
        self.gh.add(31, "후속: #30\n도입 검토")
        self.run_as(31, "succeeded", evidence_url=self.URL)
        ar.report(self.gh, 31, hold=True, evidence=self.URL)
        self.assertEqual(self.works().label(31), "succeeded (검증 완료 · 도입 보류)")
        self.assertIn("도입 보류", self.gh.comments[30][-1]["body"])
        self.gh.raw[0]["state"] = "closed"  # an old issue without a run record (#8)
        self.works().conclude(30, "hold", self.URL)
        self.assertEqual(self.works().label(30), "closed (검증 완료 · 도입 보류)")

    def test_finish_command_tells_the_earlier_issue(self):
        self.gh.add(31, "후속: #30\n도입 검토")
        ar.Ledger(self.gh, 31).create("accepted", run_id="session_x", trigger="t", attempt=1)
        proof = {"evidence_kind": "결과 댓글", "evidence_url": self.URL}
        args = ["--repo", "owner/repo", "finish", "--issue", "31"]
        with (mock.patch.object(ar, "GitHub", return_value=self.gh), mock.patch("builtins.print"),
              mock.patch.object(work, "RunError", ar.RunError),
              mock.patch.object(ar, "comment_evidence", return_value=proof),
              mock.patch("supervise.gate", return_value=None),  # see test_supervise.py
              mock.patch.dict("os.environ", {"CLAUDE_CODE_REMOTE_SESSION_ID": "session_x"})):
            self.assertEqual(ar.main([*args, "failed", "--reason", "오류", "--hold"]), 3)
            self.assertNotIn(30, self.gh.comments)
            self.assertEqual(ar.main([*args, "succeeded", "--result-comment", "1", "--hold"]), 0)
        self.assertIn("후속 #31 결과: **검증 완료 · 도입 보류**", self.gh.comments[30][0]["body"])

    def test_a_criterion_left_open_can_be_settled_later(self):
        """#340: the check of #298 was done, and the finished record of #316 still asked for it."""
        rest = [{"criterion": "로그인 방식 확인", "result": "left", "next": "확인 글 보내기"},
                {"criterion": "앱 열기", "result": "left", "next": "주소 등록"}]
        self.run_as(30, "blocked", criteria=rest)
        with self.assertRaises(ar.RunError):
            self.works().settle(30, "로그인", evidence=self.URL)
        self.gh.comments.clear()
        self.run_as(30, "succeeded", evidence_url=self.URL, criteria=rest)
        before = self.gh.comments[30][0]["body"]
        for bad in (("없는 기준", self.URL), ("", self.URL), ("로그인",), ("로그인", self.URL, "둘 다"), ("로그인", "https://example.com/x")):
            with self.assertRaises(ar.RunError, msg=bad):
                self.works().settle(30, *bad)
        self.assertEqual(self.gh.comments[30][0]["body"], before)
        self.assertEqual(self.works().settle(30, "로그인", evidence=self.URL)["left"], 1)
        self.assertEqual(self.works().settle(30, "앱", then="배포 확인")["left"], 1)
        rec = self.works().run(30)
        self.assertEqual((rec["state"], len(self.gh.comments[30])), ("succeeded", 1))
        self.assertEqual(rec["criteria"], [{"criterion": "로그인 방식 확인", "result": "pass", "evidence": self.URL},
                                           {"criterion": "앱 열기", "result": "left", "next": "배포 확인"}])
        self.assertEqual([h["event"] for h in rec["history"][-2:]], ["남은 기준 확인: 로그인 방식 확인", "남은 기준 갱신: 앱 열기"])
        self.assertEqual(self.works().label(30), "succeeded (남은 기준 1개)")

    def test_a_verdict_never_covers_up_unfinished_work(self):
        for state in ("running", "blocked", "failed"):
            self.gh.comments.clear()
            self.run_as(30, state)
            with self.assertRaises(ar.RunError):
                self.works().conclude(30, "verified", self.URL)
        self.gh.comments.clear()
        with self.assertRaises(ar.RunError):
            self.works().conclude(30, "hold", "https://example.com/x")
        self.works().conclude(30, "hold", self.URL)
        self.gh.comments[30][0]["updated_at"] = "2020-01-01T00:00:00Z"
        self.run_as(30, "failed", reason="새 시도")
        self.assertIsNone(self.works().verdict(30))

    def test_outsiders_and_pull_requests_are_not_work(self):
        self.gh.add(31, "후속: #30\n별칭: 가짜", login="stranger")
        self.gh.add(32, "후속: #30", pull_request={})
        works = self.works()
        self.assertEqual(works.members(30), [30])
        with self.assertRaises(ar.RunError):
            works.check(31)

    def test_bad_links_are_held(self):
        for n, link in ((31, "후속: #999"), (32, "후속: #33"), (33, "후속: other/repo#30"),
                        (34, "업무: 모름")):
            self.gh.add(n, f"{link}\n작업 {n}")
        for n in (31, 32, 33, 34):
            self.assertEqual(self.works().check(n)["decision"], "review", n)

    def test_personal_and_hospital_work_is_refused_here(self):
        for n, scope in ((31, "개인"), (32, "병원")):
            self.gh.add(n, f"후속: #30\n구분: {scope}\n작업 {n}")
            self.assertEqual(self.works().check(n)["decision"], "refuse")

    def test_automatic_follow_ups_stop_after_the_limit(self):
        number = 30
        for step in range(work.MAX_CHAIN):
            self.run_as(number, "succeeded")
            made = self.works().follow(number, "다음", f"단계 {step}", f"작업 {step}")
            self.assertEqual(ar.parent_of(self.gh.raw[-1]["body"], made["issue"]), number)
            number = made["issue"]
            self.assertEqual(self.works().check(number)["decision"], "proceed")
        self.assertEqual(made["remaining"], 0)
        self.run_as(number, "succeeded")
        with self.assertRaisesRegex(ar.RunError, "모두 사용"):
            self.works().follow(number, "다음", "또 하나", "작업")
        # A new instruction from a person starts a fresh allowance.
        self.gh.add(50, f"후속: #{number}\n계속하라.")
        self.run_as(50, "succeeded")
        self.assertEqual(self.works().follow(50, "다음", "새 단계", "작업")["remaining"], 2)

    def test_one_automatic_follow_up_per_issue_and_no_repeats(self):
        self.run_as(30, "succeeded")
        first = self.works().follow(30, "다음", "점검", "점검하라")["issue"]
        with self.assertRaisesRegex(ar.RunError, "이미 자동 후속"):
            self.works().follow(30, "다음", "다른 점검", "점검하라")
        self.run_as(first, "succeeded")
        with self.assertRaisesRegex(ar.RunError, "같은 요청"):
            self.works().follow(first, "다음", "점 검", "점검하라")

    def test_unfinished_or_approval_waiting_work_is_not_continued(self):
        with self.assertRaises(ar.RunError):
            self.works().follow(30, "다음", "점검", "점검하라")
        self.run_as(30, "blocked", reason="승인 대기")
        with self.assertRaisesRegex(ar.RunError, "blocked"):
            self.works().follow(30, "다음", "점검", "점검하라")


GUIDE = json.loads((pathlib.Path(__file__).parent / "action_guides.json").read_text(encoding="utf-8"))["good"][0]["guide"]


class Review(unittest.TestCase):
    LINK = "https://claude.ai/code/routines"

    def setUp(self):
        self.gh = FakeGitHub()
        self.gh.add(30, "합성 업무")

    def block(self, **extra):
        led = ar.Ledger(self.gh, 30)
        rec = led.create("accepted", run_id="s", trigger="t", attempt=1)
        led.move(rec, "blocked", reason="합성", **extra)

    def test_only_a_recorded_user_action_can_be_judged_again(self):
        self.block(waits="Q-30-1")
        with self.assertRaises(ar.RunError):
            work.Works(self.gh).review(30, False, "설정 없이도 결과를 확인함")
        self.block(needs="권한", action="설정을 켠다")
        for bad in ({"user": False, "why": "짧음"}, {"user": True, "why": "사용자 계정에서만 바꿀 수 있음", "action": "켤까요?", "purpose": "목적", "link": self.LINK},
                    {"user": True, "why": "사용자 계정에서만 바꿀 수 있음", "action": "설정 변경"},
                    {"user": True, "why": "사용자 계정에서만 바꿀 수 있음", "action": "설정 변경", "purpose": "자동 실행", "link": self.LINK}):  # no guide (#301)
            with self.assertRaises(ar.RunError, msg=bad):
                work.Works(self.gh).review(30, **bad)
        first = work.Works(self.gh).review(30, True, "사용자 계정에서만 바꿀 수 있음", "설정 변경", "자동 실행", self.LINK, GUIDE)
        self.assertIn("노트북에서만 가능", list(self.gh.pages("issues/30/comments"))[-1]["body"])
        self.assertEqual(work.Works(self.gh).review(30, False, "다른 방법으로 같은 결과를 확인함"), first)  # one comment, the newest judgement
        self.assertEqual(work.Works(self.gh).state(30), "blocked")  # the run record is not touched

    def test_a_spared_action_names_the_other_issues_that_still_ask_for_it(self):
        """#344: #239 was judged again, #214 with the same action was not and kept asking for a key that was there."""
        for n, body in ((31, "후속: #30"), (32, "후속: #31"), (33, "후속: #30"), (40, "다른 업무")):
            self.gh.add(n, f"{body}\n\n합성 {n}")
        for n, action in ((30, "키 등록"), (31, "키 등록"), (32, "키  등록."), (33, "시트 연결"), (40, "키 등록")):
            led = ar.Ledger(self.gh, n)
            led.move(led.create("accepted", run_id="s", trigger="t", attempt=1), "blocked", reason="합성", needs="권한", action=action)
        why = "키는 이미 등록됨을 실제 호출로 확인함"
        out, err = io.StringIO(), io.StringIO()
        with mock.patch.object(work, "GitHub", lambda repo: self.gh), contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            self.assertEqual(work.main(["--repo", "o/r", "review", "--issue", "31", "--user", "no", "--why", why]), 0)
        self.assertIn("#30, #32.", err.getvalue())  # not another action (#33), not other work (#40)
        self.assertTrue(out.getvalue().strip().isdigit())  # what other programs read stays the comment number
        work.Works(self.gh).review(30, False, why)
        self.assertEqual(work.Works(self.gh).twins(31), [32])  # an issue already judged is not named again

    def test_nobody_is_asked_while_a_report_on_the_same_work_is_unread(self):
        """#371: the owner had done the setup. GPT said so on #223, and #230 was judged to need it again."""
        def say(n, body, app, at="2099-01-01T00:00:00Z"):
            self.gh.next_id += 1
            self.gh.comments.setdefault(n, []).append({"id": self.gh.next_id, "user": {"login": "owner"}, "body": body, "created_at": at,
                                                       "updated_at": at, "performed_via_github_app": {"slug": app}})
            return f"C-{self.gh.next_id}"
        gpt = "chatgpt-codex-connector"
        self.gh.add(31, "후속: #30\n\n합성 31")
        self.gh.add(40, "다른 업무")
        for n in (30, 31):
            led = ar.Ledger(self.gh, n)
            led.move(led.create("accepted", run_id="s", trigger="t", attempt=1), "blocked", reason="합성", needs="권한", action="설정 변경")
        say(30, "세션이 끝나기 전의 글", gpt, "2000-01-01T00:00:00Z")
        say(30, "[GPT 독립 검증 / 합성] 기록 일치", gpt)  # an opinion tells nothing about what the user did
        say(30, "[GPT → Muse] ping", gpt)
        say(40, "다른 업무의 글", gpt)
        ask = ("사용자 계정에서만 바꿀 수 있음", "설정 변경", "자동 실행", self.LINK, GUIDE)
        work.Works(self.gh).review(31, True, *ask)
        done = say(30, "사용자 최초 설정 수행 완료", gpt)
        for call in (lambda: work.Works(self.gh).review(31, True, *ask),
                     lambda: ar.check_block(ar.Ledger(self.gh, 31), None, "권한", "설정 변경", "자동 실행", self.LINK, "다른 방법이 없음을 확인함", 30, GUIDE)):
            with self.assertRaisesRegex(ar.RunError, f"#30 {done}"):
                call()
        work.Works(self.gh).review(31, False, "사용자가 이미 끝낸 조치임")  # taking a request away is always possible
        say(30, f"확인: {done}", "claude")
        work.Works(self.gh).review(31, True, *ask)

    def test_the_second_press_of_a_button_is_a_duplicate(self):
        for n in (31, 32):
            self.gh.add(n, f"후속: #30\n요청: N-30-claude-0abc123\n구분: 시험\n\n합성 {n}")
        self.gh.add(33, "후속: #30\n요청: N-30-claude-0abc123-2\n구분: 시험\n\n합성")
        works = work.Works(self.gh)
        self.assertEqual([works.check(n)["decision"] for n in (31, 32, 33)], ["proceed", "duplicate", "proceed"])
        self.assertEqual(works.check(32)["of"], 31)


if __name__ == "__main__":
    unittest.main()
