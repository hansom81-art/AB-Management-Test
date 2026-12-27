"""Messages to Muse: the listener accepts only GPT's own, and Claude's automation ignores them."""
import json
import pathlib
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
    def test_it_answers_with_the_id_of_the_order(self):
        self.assertRegex(inbox.reply(comment(), [], time.time()), r"^답변: M-9\npong at=\S+Z$")
        self.assertIn("listener=ok", inbox.reply(comment("[GPT -> Muse] status\n설명"), [], time.time()))

    def test_it_ignores_everything_else(self):
        own = inbox.reply(comment(), [], time.time())
        for name, item, seen in (
                ("repeated", comment(), [9]), ("Claude", comment(app="claude"), []),
                ("a token or a person", comment(app=None), []), ("a stranger", comment(login="x"), []),
                ("edited", comment(edited=True), []), ("old", comment(at=90000), []),
                ("its own answer", comment(own), []), ("a quote", comment("> [GPT → Muse] ping"), []),
                ("shell", comment("[GPT → Muse] ping; ls"), []), ("other work", comment("[GPT → Muse] run ls"), []),
                ("for Claude", comment("[GPT → Claude] ping"), [])):
            with self.subTest(name):
                self.assertIsNone(inbox.reply(item, seen, time.time()))

    def test_one_order_is_answered_once_across_restarts(self):
        with tempfile.TemporaryDirectory() as home, mock.patch.object(inbox, "fetch", lambda: [comment()]), \
                mock.patch.object(inbox, "STATE", f"{home}/seen.json"), mock.patch("builtins.print"):
            self.assertEqual((inbox.once(), inbox.once()), (1, 0))
            self.assertEqual(json.loads(pathlib.Path(home, "seen.json").read_text()), [9])

    def run_for(self, minutes, once):
        clock = [0]
        with mock.patch.object(inbox, "once", once), mock.patch("builtins.print"), \
                mock.patch.object(inbox.time, "time", lambda: clock[0]), \
                mock.patch.object(inbox.time, "sleep", lambda s: clock.__setitem__(0, clock[0] + s)):
            inbox.main([str(minutes)])

    def test_an_idle_day_stays_far_below_the_anonymous_limit(self):
        for error in (None, OSError("HTTP 403")):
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
