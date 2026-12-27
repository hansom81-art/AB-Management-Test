"""Messages to Muse: the listener accepts only GPT's own, and Claude's automation ignores them."""
import fcntl
import http.client
import json
import pathlib
import signal
import subprocess
import sys
import tempfile
import time
import unittest
from unittest import mock

ROOT = pathlib.Path(__file__).parents[1]
sys.path[:0] = [str(ROOT / "scripts" / "agent-run"), str(ROOT / "scripts" / "muse"), str(ROOT / "tests")]
import agent_run as ar  # noqa: E402
import ask  # noqa: E402
import inbox  # noqa: E402
from test_agent_run import FakeGitHub, ago  # noqa: E402

OWNER = inbox.REPO.split("/")[0]


def comment(body="[GPT → Muse] ping", app=inbox.GPT, login=OWNER, at=60, edited=False, number=9):
    return {"id": number, "body": body, "user": {"login": login}, "created_at": ago(at),
            "updated_at": ago(at - 5 if edited else at), "performed_via_github_app": app and {"slug": app}}


class InboxTest(unittest.TestCase):
    def setUp(self):
        home = tempfile.TemporaryDirectory()
        self.addCleanup(home.cleanup)
        self.state, self.comments, self.said = f"{home.name}/seen.json", [comment()], []
        for name, value in (("STATE", self.state), ("fetch", lambda: self.comments)):
            patch = mock.patch.object(inbox, name, value)
            patch.start()
            self.addCleanup(patch.stop)
        patch = mock.patch("builtins.print", lambda *a, **k: self.said.append(a[0]))
        patch.start()
        self.addCleanup(patch.stop)

    def test_it_answers_with_the_id_of_the_order(self):
        self.comments = [comment(), comment("[GPT -> Muse] status\n설명", number=10),
                         comment("[GPT → Muse] test", number=11)]
        self.assertEqual(inbox.once(), 3)
        self.assertRegex(self.said[0], r"^답변: M-9\npong tries=1 at=\S+Z$")
        self.assertRegex(self.said[1], r"^답변: M-10\nlistener=ok handled=1 failed=0 ")
        self.assertRegex(self.said[2], r"^답변: M-11\ntest=ok sha256=\w{12} ")

    def test_it_ignores_everything_else(self):
        own = "답변: M-9\npong tries=1 at=2026-12-27T00:00:00Z"
        for name, item in (
                ("Claude", comment(app="claude")), ("a token or a person", comment(app=None)),
                ("a stranger", comment(login="x")), ("edited", comment(edited=True)), ("old", comment(at=90000)),
                ("its own answer", comment(own)), ("a quote", comment("> [GPT → Muse] ping")),
                ("shell", comment("[GPT → Muse] ping; ls")), ("an argument", comment("[GPT → Muse] test ls")),
                ("other work", comment("[GPT → Muse] run ls")), ("for Claude", comment("[GPT → Claude] ping"))):
            with self.subTest(name):
                self.assertIsNone(inbox.wanted(item, time.time()))

    def test_one_order_is_answered_once_across_restarts(self):
        self.assertEqual((inbox.once(), inbox.once()), (1, 0))
        inbox.main(["show"])  # an answer that was lost on the screen can be read again
        self.assertEqual(self.said[0], self.said[2])
        self.assertRegex(self.said[1], r"^마지막 확인: \d{4}-")

    def test_the_file_of_the_first_version_still_counts(self):
        pathlib.Path(self.state).write_text("[9]")
        self.assertEqual(inbox.once(), 0)

    def crash(self):
        """A real process that is killed in the middle of the work."""
        code = ("import json, os, signal, sys; sys.path.insert(0, sys.argv[1]); import inbox; "
                "inbox.STATE = sys.argv[2]; inbox.fetch = lambda: json.loads(sys.argv[3]); "
                "inbox.work = lambda *a: os.kill(os.getpid(), signal.SIGKILL); inbox.main([])")
        ran = subprocess.run([sys.executable, "-c", code, str(ROOT / "scripts" / "muse"), self.state,
                              json.dumps(self.comments)], timeout=30)
        self.assertEqual(ran.returncode, -signal.SIGKILL)

    def test_a_killed_order_is_finished_by_the_next_run(self):
        self.crash()
        self.comments = []  # it is remembered even if the comment can no longer be read
        inbox.main([])
        self.assertRegex(self.said[0], r"^답변: M-9\npong tries=2 ")

    def test_an_order_that_always_kills_the_listener_stops_after_two_attempts(self):
        self.crash()
        self.crash()
        inbox.main([])
        self.assertRegex(self.said[0], r"^불가: M-9\n중단됨 tries=2 ")
        self.assertEqual(inbox.once(), 0)

    def test_an_error_is_retried_once_and_then_reported(self):
        with mock.patch.object(inbox, "work", side_effect=[RuntimeError("x"), "pong"]):
            inbox.once()
        self.comments = [comment(number=10)]
        with mock.patch.object(inbox, "work", side_effect=RuntimeError("x")) as work:
            inbox.once()
        self.assertEqual(work.call_count, 2)
        self.assertRegex("\n".join(self.said), r"답변: M-9\npong tries=2 [^\n]*\n불가: M-10\nRuntimeError: x tries=2")

    def test_a_second_listener_does_nothing(self):
        with open(self.state + ".lock", "w") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            inbox.main([])
        self.assertEqual(self.said, ["이미 실행 중"])

    def run_for(self, minutes, once):
        clock = [0]
        with mock.patch.object(inbox, "once", once), mock.patch("builtins.print"), \
                mock.patch.object(inbox.time, "time", lambda: clock[0]), \
                mock.patch.object(inbox.time, "sleep", lambda s: clock.__setitem__(0, clock[0] + s)):
            inbox.listen(60 * minutes)

    def test_an_idle_day_stays_far_below_the_anonymous_limit(self):
        for error in (None, OSError("HTTP 403"), http.client.IncompleteRead(b"")):
            once = mock.Mock(return_value=0, side_effect=error)
            self.run_for(24 * 60, once)
            self.assertLess(once.call_count, 24 * 8)  # GitHub allows 60 an hour
        once = mock.Mock(return_value=0)
        self.run_for(0, once)
        self.assertEqual(once.call_count, 1)


class ClaudeStaysOutTest(unittest.TestCase):
    def setUp(self):
        self.gh = FakeGitHub()
        self.led = ar.Ledger(self.gh, 7)

    def test_an_issue_for_muse_starts_no_claude_session(self):
        self.gh.issues[7]["title"] = "[GPT → Muse] ping"
        self.assertIsNone(ar.queue(self.led))
        with self.assertRaisesRegex(ar.RunError, "Muse"):
            ar.claim(self.led, "s1", "github:issues.opened")
        self.led.create("queued", retry=True)  # by hand, through Run workflow
        starts = []
        ar.sweep(self.gh, start=lambda *a: starts.append(a) or ("cse_x", None))
        self.assertEqual(starts, [])

    def test_an_issue_about_muse_is_still_claudes(self):
        self.gh.issues[7]["title"] = "[GPT → Claude] GPT–Muse 직접 통신"
        self.assertEqual(ar.queue(self.led)["state"], "queued")
        self.assertEqual(ar.claim(self.led, "s1", "github:issues.opened")["state"], "accepted")

    def test_a_comment_for_muse_does_not_reopen_finished_work(self):
        ar.claim(self.led, "s1", "github:issues.opened")
        note = self.gh.call("issues/7/comments", "POST", {"body": "결과"})
        with mock.patch("supervise.gate", return_value=None):  # see test_supervise.py
            ar.finish(self.led, "s1", "succeeded", comment=note["id"])
        for body in ("[GPT → Muse] ping", "회신: M-4\n계속"):
            made = self.gh.call("issues/7/comments", "POST", {"body": body})
            made.update(created_at=ago(-5), performed_via_github_app={"slug": ask.GPT})
        self.assertEqual(ask.settle(self.gh), [])


if __name__ == "__main__":
    unittest.main()
