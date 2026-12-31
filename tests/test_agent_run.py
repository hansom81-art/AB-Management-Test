import datetime as dt
import io
import json
import pathlib
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
from unittest import mock

sys.path.insert(0, str(pathlib.Path(__file__).parents[1] / "scripts" / "agent-run"))
import agent_run as ar  # noqa: E402
import supervise  # noqa: E402

TASK = {"purpose": "합성 기능 사용", "link": "https://claude.ai/code/routines", "tried": "이 세션의 도구로는 설정을 바꿀 수 없음",
        "guide": json.loads((pathlib.Path(__file__).parent / "action_guides.json").read_text(encoding="utf-8"))["good"][0]["guide"]}


def ago(seconds):
    then = dt.datetime.now(dt.timezone.utc) - dt.timedelta(seconds=seconds)
    return then.strftime("%Y-%m-%dT%H:%M:%SZ")


class FakeGitHub:
    owner, repo = "owner", "owner/repo"

    def __init__(self):
        self.login, self.comments, self.next_id, self.patches = "owner", [], 1, 0
        self.runs, self.pulls, self.before_post = {}, {}, None
        self.issues = {7: self.issue(7)}

    def issue(self, number):
        return {"number": number, "title": "합성", "body": "", "state": "open", "user": {"login": "owner"}}

    def pages(self, path):
        if path.startswith("issues?"):
            return iter([*self.issues.values(), {"number": 99, "pull_request": {}}])
        if path.startswith("pulls?"):
            return iter(self.pulls.values())
        if path.startswith("issues/comments?"):
            return iter([dict(c) for c in self.comments])
        number = int(path.split("/")[1])
        return iter([dict(c) for c in self.comments if c["issue"] == number])

    def call(self, path, method="GET", body=None):
        if method == "POST":
            if self.before_post:
                hook, self.before_post = self.before_post, None
                hook()
            made = {"id": self.next_id, "user": {"login": self.login}, "body": body["body"],
                    "issue": int(path.split("/")[1]), "created_at": ar.now(),
                    "issue_url": f"https://x/{path.rsplit('/', 1)[0]}", "html_url": "c"}
            self.next_id += 1
            self.comments.append(made)
            return made
        if path.startswith("actions/runs/"):
            return self.runs[int(path.split("/")[-1])]
        if path.startswith("pulls/"):
            return self.pulls[int(path.split("/")[-1])]
        if method == "GET" and path.startswith("issues/comments/"):
            return next(c for c in self.comments if c["id"] == int(path.split("/")[-1]))
        if method == "GET":
            return self.issues[int(path.split("/")[-1])]
        cid = int(path.split("/")[-1])
        if method == "DELETE":
            self.comments = [c for c in self.comments if c["id"] != cid]
        else:
            self.patches += 1
            next(c for c in self.comments if c["id"] == cid)["body"] = body["body"]


class AgentRunTest(unittest.TestCase):
    def setUp(self):
        self.gh = FakeGitHub()
        self.led = ar.Ledger(self.gh, 7)
        gate = mock.patch("supervise.gate", side_effect=lambda ledger, run, state, criteria=None: criteria)
        gate.start()  # test_supervise.py covers it
        self.addCleanup(gate.stop)

    def claim(self, run="s1"):
        rec = ar.claim(self.led, run, "github:issues.opened")
        supervise.accept_skill(self.led, run, supervise.skill_facts(supervise.SKILL.read_text(encoding="utf-8"))[0])
        return rec

    def note(self, issue=7):
        return self.gh.call(f"issues/{issue}/comments", "POST", {"body": "결과"})["id"]

    def run_step(self, code, run="s1", timeout=10, retries=1):
        with tempfile.NamedTemporaryFile() as log:
            result = ar.run_command(self.led, run, "step", [sys.executable, "-c", code],
                                    timeout, retries, log.name)
            return result, log.read().decode()

    def age_record(self, index, field, seconds):
        rec = self.led.records()[index]
        rec[field] = ago(seconds)
        self.led.save(rec)

    def test_full_success_needs_matching_green_actions_run(self):
        ar.queue(self.led)
        self.claim()
        self.assertEqual(self.run_step("print('ok')"), (0, "ok\n"))
        self.gh.pulls[3] = {"head": {"sha": "new"}}
        self.gh.runs[9] = {"conclusion": "success", "head_sha": "old", "html_url": "u",
                           "path": ar.VERIFY}
        for args in ({}, {"pr": 3, "evidence": 9}):
            with self.assertRaises(ar.RunError):
                ar.finish(self.led, "s1", "succeeded", **args)
        self.gh.runs[9].update(head_sha="new", path=".github/workflows/other.yml")
        with self.assertRaises(ar.RunError):
            ar.finish(self.led, "s1", "succeeded", pr=3, evidence=9)
        self.gh.runs[9]["path"] = ar.VERIFY
        ar.finish(self.led, "s1", "succeeded", pr=3, evidence=9)
        rec = self.led.attempts()[0]
        self.assertEqual([h["event"] for h in rec["history"]][0:3:2], ["accepted", "running"])
        self.assertEqual((rec["state"], rec["pr"], rec["evidence_url"]), ("succeeded", 3, "u"))
        with self.assertRaises(ar.RunError):
            self.claim("s2")

    def test_queue_is_idempotent(self):
        ar.queue(self.led)
        self.assertIsNone(ar.queue(self.led))
        self.assertEqual(len(self.gh.comments), 1)

    def test_second_session_is_refused_and_same_session_resumes(self):
        first = self.claim()
        self.assertEqual(self.claim()["comment_id"], first["comment_id"])
        with self.assertRaises(ar.RunError):
            self.claim("s2")
        self.assertEqual(len(self.gh.comments), 1)

    def test_simultaneous_claims_leave_one_winner(self):
        self.gh.before_post = lambda: self.led.create(
            "accepted", run_id="rival", trigger="t", attempt=1)
        with self.assertRaises(ar.RunError):
            self.claim()
        self.assertEqual([r["run_id"] for r in self.led.attempts()], ["rival"])

    def test_stale_attempt_is_replaced_until_the_limit(self):
        for n in range(1, ar.MAX_ATTEMPTS + 1):
            self.assertEqual(self.claim(f"s{n}")["attempt"], n)
            self.age_record(n - 1, "heartbeat_at", ar.STALE_LIMIT + 5)
        with self.assertRaisesRegex(ar.RunError, "최대 시도"):
            self.claim("s9")
        self.assertEqual({r["state"] for r in self.led.attempts()}, {"failed"})

    def test_retries_are_bounded(self):
        self.claim()
        code, log = self.run_step("print('x'); raise SystemExit(4)", retries=2)
        self.assertEqual((code, log), (4, "x\n" * 3))

    def test_timeout_kills_the_step(self):
        self.claim()
        self.assertEqual(self.run_step("import time; time.sleep(30)", timeout=1, retries=0)[0], 124)

    def test_heartbeat_continues_between_steps_and_stops_at_the_end(self):
        self.claim()
        self.age_record(0, "heartbeat_at", ar.STALE_LIMIT - 5)
        loop = threading.Thread(target=ar.beat_loop, args=(self.led, "s1", 0.05))
        loop.start()  # No step is running: this is a session that only edits files.
        time.sleep(0.3)
        self.assertLess(ar.age(self.led.attempts()[0]["heartbeat_at"]), 5)
        ar.finish(self.led, "s1", "blocked", reason="승인 필요",
                  needs="권한", action="설정을 켠다", **TASK)
        loop.join(5)
        self.assertFalse(loop.is_alive())
        self.assertEqual(self.led.attempts()[0]["state"], "blocked")

    def test_heartbeat_does_not_extend_the_total_limit(self):
        self.claim()
        self.age_record(0, "created_at", ar.TOTAL_LIMIT + 5)
        self.assertFalse(ar.Ledger(self.gh, 7).beat("s1"))

    def test_resume_after_a_long_block_restarts_the_clock(self):
        self.claim()
        ar.finish(self.led, "s1", "blocked", reason="승인 필요",
                  needs="권한", action="설정을 켠다", **TASK)
        self.age_record(0, "created_at", ar.TOTAL_LIMIT + 5)
        self.run_step("pass")
        self.assertIsNone(ar.expired(self.led.attempts()[0]))

    def test_success_without_a_pr_needs_a_result_comment(self):
        self.claim()
        self.run_step("pass")
        status = self.gh.comments[0]["id"]
        for bad in (status, self.note(issue=8)):
            with self.assertRaises(ar.RunError):
                ar.finish(self.led, "s1", "succeeded", comment=bad)
        good = self.note()
        self.gh.pulls[3] = {"number": 3, "title": "x", "body": "Refs #7",
                            "created_at": ar.now()}
        with self.assertRaisesRegex(ar.RunError, "PR #3"):
            ar.finish(self.led, "s1", "succeeded", comment=good)
        self.gh.pulls[3]["body"] = "Refs #70"
        rec = ar.finish(self.led, "s1", "succeeded", comment=good)
        self.assertEqual((rec["state"], rec["evidence_url"]), ("succeeded", "c"))

    def test_success_without_any_step_still_needs_evidence(self):
        self.claim()  # A pure investigation may never call run_command.
        with self.assertRaises(ar.RunError):
            ar.finish(self.led, "s1", "succeeded")
        rec = ar.finish(self.led, "s1", "succeeded", comment=self.note())
        self.assertEqual(rec["state"], "succeeded")

    def test_automatic_session_cannot_claim_another_issue(self):
        env = {"CCR_TRIGGER_EVENT": "issues.opened", "CCR_TRIGGER_ISSUE_NUMBER": "7",
               "CCR_TRIGGER_REPO": "Owner/Repo"}
        ar.check_target(7, "owner/repo", env)
        ar.check_target(14, "owner/repo", {})  # started by a person
        for issue, repo in ((14, "owner/repo"), (7, "owner/other")):
            with self.assertRaises(ar.RunError):
                ar.check_target(issue, repo, env)
        with self.assertRaises(ar.RunError):
            ar.check_target(7, "owner/repo", {"CCR_TRIGGER_EVENT": "issues.opened"})

    def test_repository_falls_back_to_the_checkout(self):
        def origin(url):
            return mock.patch.object(ar.subprocess, "run", return_value=mock.Mock(stdout=url))
        for url in ("https://github.com/owner/my.repo\n", "https://github.com/owner/my.repo.git\n",
                    "git@github.com:owner/my.repo.git\n",
                    "http://local_proxy@127.0.0.1:8080/git/owner/my.repo\n"):
            with origin(url):
                self.assertEqual(ar.default_repo({}), "owner/my.repo", url)
        for url in ("", "https://example.com/owner/repo\n"):
            with origin(url):
                self.assertIsNone(ar.default_repo({}), url)
        with origin("https://github.com/owner/other\n"):
            self.assertEqual(ar.default_repo({"CCR_TRIGGER_REPO": "owner/repo"}), "owner/repo")

    def test_only_open_issues_by_the_owner_are_claimed(self):
        for change in ({"state": "closed"}, {"pull_request": {}},
                       {"user": {"login": "stranger"}}):
            self.gh.issues[7] = {**self.gh.issue(7), **change}
            with self.assertRaises(ar.RunError):
                self.claim()
        self.assertEqual(self.gh.comments, [])

    def test_follow_up_records_its_parent(self):
        self.gh.issues[7]["body"] = "후속: #5\r\n내용"
        self.assertEqual(self.claim()["parent"], 5)
        for body in ("내용\n후속: #5", "후속: #7", "후속: #0", "", None):
            self.assertIsNone(ar.parent_of(body, 7))

    def test_blocked_session_cannot_resume_after_takeover(self):
        self.claim()
        ar.finish(self.led, "s1", "blocked", reason="승인 필요",
                  needs="권한", action="설정을 켠다", **TASK)
        self.claim("s2")
        with self.assertRaises(ar.RunError):
            self.run_step("pass")

    def test_sweep_reports_each_problem_once(self):
        ar.queue(self.led)
        self.assertEqual(ar.sweep(self.gh), [])
        self.age_record(0, "created_at", ar.START_LIMIT + 5)
        self.assertEqual(len(ar.sweep(self.gh)), 1)
        self.assertIn("사용자가 할 일은 없습니다", self.gh.comments[-1]["body"])  # GPT takes it, see ask.py
        self.claim()
        self.age_record(1, "created_at", ar.TOTAL_LIMIT + 5)
        self.assertEqual(ar.sweep(self.gh), [(7, "전체 제한 시간 초과")])
        self.assertEqual(ar.sweep(self.gh), [])

    def by_app(self, slug, number=7, parent=None):
        self.gh.issues[number] = {**self.gh.issue(number), "performed_via_github_app": {"slug": slug},
                                  "body": f"후속: #{parent}" if parent else ""}

    def missed(self, results):
        """Returns the list of API starts and a sweep whose starts give these results."""
        calls, results = [], iter(results)

        def start(repo, number):
            calls.append((repo, number))
            return next(results)
        return calls, lambda: ar.sweep(self.gh, only=7, start=start)

    def test_unclaimed_issue_is_started_through_the_api(self):
        ar.queue(self.led)
        calls, sweep = self.missed([("s9", None)])
        self.assertEqual((sweep(), calls), ([], []))  # still within the waiting time
        self.age_record(0, "created_at", ar.START_LIMIT + 5)
        self.assertEqual((sweep(), calls), ([], [("owner/repo", 7)]))
        self.assertEqual(sweep(), [])  # waits for the started session
        self.assertEqual(len(calls), 1)
        self.claim("s9")
        self.assertEqual((sweep(), len(calls)), ([], 1))

    def test_api_start_is_recognised_despite_the_id_prefix(self):
        records = [{}, {"fires": [{"result": "HTTP 500"}, {"result": "cse_a1"}]}]
        self.assertTrue(ar.started_by_api(records, "session_a1"))
        self.assertFalse(ar.started_by_api(records, "session_b2"))

    def test_api_starts_are_bounded_and_the_failure_is_reported(self):
        ar.queue(self.led)
        self.age_record(0, "created_at", ar.START_LIMIT + 5)
        calls, sweep = self.missed([(None, "HTTP 503"), ("s2", None), (None, "HTTP 401")])
        for _ in range(ar.MAX_FIRES):
            self.assertEqual(sweep(), [])
            rec = self.led.records()[0]
            rec["fires"][-1]["at"] = ago(ar.START_LIMIT + 5)
            self.led.save(rec)
        self.assertIn("HTTP 401", sweep()[0][1])
        self.assertEqual((len(calls), sweep()), (ar.MAX_FIRES, []))

    def test_claimed_issue_is_never_started_again(self):
        ar.queue(self.led)
        self.claim()
        self.age_record(0, "created_at", ar.TIMER_LIMIT + 5)
        calls, sweep = self.missed([])
        self.assertEqual((sweep(), calls), ([], []))

    def test_queued_record_that_loses_the_race_to_a_claim_starts_nothing(self):
        self.gh.before_post = lambda: self.claim()  # the session posts first (#127)
        ar.queue(self.led)
        self.assertEqual([r["state"] for r in self.led.records()], ["queued", "accepted"])
        self.assertGreater(*(r["comment_id"] for r in self.led.records()))
        self.age_record(0, "created_at", ar.TIMER_LIMIT + 5)
        calls, sweep = self.missed([])
        self.assertEqual((sweep(), calls), ([], []))
        ar.Ledger.move(self.led, self.led.records()[1], "failed", reason="x")
        ar.retry(self.led)  # a real retry still waits for a new session
        calls, sweep = self.missed([("s9", None)])
        self.assertEqual((sweep(), len(calls)), ([], 1))

    def test_claude_cannot_keep_starting_itself(self):
        for number in range(4, 8):
            self.by_app("claude", number, number - 1)
        self.gh.issues[3] = self.gh.issue(3)
        ar.queue(self.led)
        self.age_record(0, "created_at", ar.START_LIMIT + 5)
        calls, sweep = self.missed([])
        self.assertIn("연속으로", sweep()[0][1])
        self.assertEqual(calls, [])

    def test_hourly_limit_keeps_the_issue_queued(self):
        other = ar.Ledger(self.gh, 8)
        other.create("queued", fires=[{"at": ar.now(), "result": "x"}] * ar.HOURLY_FIRES)
        ar.queue(self.led)
        self.age_record(0, "created_at", ar.START_LIMIT + 5)
        calls, sweep = self.missed([])
        self.assertEqual((sweep(), calls, self.led.records()[0]["state"]), ([], [], "queued"))

    def test_missing_api_trigger_names_the_cause(self):
        self.by_app("claude")
        ar.queue(self.led)
        self.age_record(0, "created_at", ar.START_LIMIT + 5)
        self.assertIn("Claude 앱으로 등록한 이슈", ar.sweep(self.gh, only=7)[0][1])

    def test_retry_starts_at_once_but_not_twice(self):
        ar.queue(self.led)
        with self.assertRaises(ar.RunError):
            ar.retry(self.led)
        self.age_record(0, "created_at", ar.START_LIMIT + 5)
        ar.sweep(self.gh)
        ar.retry(self.led)
        calls, sweep = self.missed([("s9", None)])
        self.assertEqual((sweep(), len(calls)), ([], 1))
        self.claim("s9")
        with self.assertRaises(ar.RunError):
            ar.retry(self.led)

    def test_strangers_and_closed_issues_are_not_started(self):
        ar.queue(self.led)
        self.age_record(0, "created_at", ar.START_LIMIT + 5)
        calls, sweep = self.missed([])
        for change in ({"state": "closed"}, {"user": {"login": "stranger"}}):
            self.gh.issues[7] = {**self.gh.issue(7), **change}
            self.assertEqual((sweep(), calls), ([], []))

    def test_token_is_sent_only_to_the_official_address(self):
        with self.assertRaises(ar.RunError):
            ar.fire("https://example.com/fire", "secret", "owner/repo", 7)
        reply = io.BytesIO(b'{"claude_code_session_id": "session_1"}')
        with mock.patch("urllib.request.urlopen", return_value=reply) as opened:
            self.assertEqual(ar.fire(ar.FIRE_HOST + "trig_1/fire", "secret", "owner/repo", 7),
                             ("session_1", None))
        sent = opened.call_args[0][0]
        self.assertEqual(json.loads(json.loads(sent.data)["text"]),
                         {"repository": "owner/repo", "issue": 7})
        self.assertEqual(sent.get_header("Authorization"), "Bearer secret")
        denied = urllib.error.HTTPError("u", 401, "no", {}, None)
        with mock.patch("urllib.request.urlopen", side_effect=denied):
            self.assertEqual(ar.fire(ar.FIRE_HOST + "trig_1/fire", "secret", "owner/repo", 7),
                             (None, "HTTP 401"))

    def test_watch_ends_when_a_session_claims(self):
        ar.queue(self.led)
        threading.Timer(0.05, self.claim).start()
        self.assertEqual(ar.watch(self.gh, 7, None, wait=0.02), [])
        self.assertEqual(len(self.led.attempts()), 1)

    def test_outsiders_cannot_forge_records(self):
        self.gh.login = "stranger"
        self.led.create("succeeded", run_id="x", trigger="t", attempt=1)
        self.gh.login = "owner"
        self.assertEqual(self.led.records(), [])
        self.assertEqual(self.claim()["attempt"], 1)

    def test_values_cannot_break_out_of_the_marker(self):
        self.claim()
        ar.finish(self.led, "s1", "failed", reason="a --> b | c")
        self.assertEqual(self.led.records()[0]["reason"], "a --> b | c")


if __name__ == "__main__":
    unittest.main()
