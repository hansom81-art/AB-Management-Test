import datetime as dt
import pathlib
import sys
import tempfile
import threading
import time
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).parents[1] / "scripts" / "agent-run"))
import agent_run as ar  # noqa: E402


def ago(seconds):
    then = dt.datetime.now(dt.timezone.utc) - dt.timedelta(seconds=seconds)
    return then.strftime("%Y-%m-%dT%H:%M:%SZ")


class FakeGitHub:
    owner = "owner"

    def __init__(self):
        self.login, self.comments, self.next_id, self.patches = "owner", [], 1, 0
        self.runs, self.pulls, self.before_post = {}, {}, None
        self.issues = {7: self.issue(7)}

    def issue(self, number):
        return {"number": number, "body": "", "state": "open", "user": {"login": "owner"}}

    def pages(self, path):
        if path.startswith("issues?"):
            return iter([*self.issues.values(), {"number": 99, "pull_request": {}}])
        if path.startswith("pulls?"):
            return iter(self.pulls.values())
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

    def claim(self, run="s1"):
        return ar.claim(self.led, run, "github:issues.opened")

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
        self.assertEqual([h["event"] for h in rec["history"]][:2], ["accepted", "running"])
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
        ar.finish(self.led, "s1", "blocked", reason="승인 필요")
        loop.join(5)
        self.assertFalse(loop.is_alive())
        self.assertEqual(self.led.attempts()[0]["state"], "blocked")

    def test_heartbeat_does_not_extend_the_total_limit(self):
        self.claim()
        self.age_record(0, "created_at", ar.TOTAL_LIMIT + 5)
        self.assertFalse(ar.Ledger(self.gh, 7).beat("s1"))

    def test_resume_after_a_long_block_restarts_the_clock(self):
        self.claim()
        ar.finish(self.led, "s1", "blocked", reason="승인 필요")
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
        ar.finish(self.led, "s1", "blocked", reason="승인 필요")
        self.claim("s2")
        with self.assertRaises(ar.RunError):
            self.run_step("pass")

    def test_sweep_reports_each_problem_once(self):
        ar.queue(self.led)
        self.assertEqual(ar.sweep(self.gh), [])
        self.age_record(0, "created_at", ar.START_LIMIT + 5)
        self.assertEqual(len(ar.sweep(self.gh)), 1)
        self.assertIn("@owner", self.gh.comments[-1]["body"])
        self.claim()
        self.age_record(1, "created_at", ar.TOTAL_LIMIT + 5)
        self.assertEqual(ar.sweep(self.gh), [(7, "전체 제한 시간 초과")])
        self.assertEqual(ar.sweep(self.gh), [])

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
