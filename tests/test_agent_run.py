import datetime as dt
import pathlib
import sys
import tempfile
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

    def pages(self, path):
        if path.startswith("issues?"):
            return iter([{"number": 7}, {"number": 8, "pull_request": {}}])
        return iter([dict(c) for c in self.comments])

    def call(self, path, method="GET", body=None):
        if method == "POST":
            if self.before_post:
                hook, self.before_post = self.before_post, None
                hook()
            made = {"id": self.next_id, "user": {"login": self.login}, "body": body["body"]}
            self.next_id += 1
            self.comments.append(made)
            return made
        if path.startswith("actions/runs/"):
            return self.runs[int(path.split("/")[-1])]
        if path.startswith("pulls/"):
            return self.pulls[int(path.split("/")[-1])]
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

    def run_step(self, code, run="s1", timeout=10, retries=1, beat=60):
        with tempfile.NamedTemporaryFile() as log:
            result = ar.run_command(self.led, run, "step", [sys.executable, "-c", code],
                                    timeout, retries, log.name, beat)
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
        self.gh.runs[9] = {"conclusion": "success", "head_sha": "old", "html_url": "u"}
        for args in ({}, {"pr": 3, "evidence": 9}):
            with self.assertRaises(ar.RunError):
                ar.finish(self.led, "s1", "succeeded", **args)
        self.gh.runs[9]["head_sha"] = "new"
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

    def test_heartbeat_is_written_during_a_step(self):
        self.claim()
        before = self.gh.patches
        self.run_step("import time; time.sleep(1)", beat=0.2)
        self.assertGreater(self.gh.patches - before, 3)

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
