"""Synthetic runs through the real queue: no CLI, no network, no account."""
import contextlib
import importlib.util
import io
import json
import pathlib
import tempfile
import unittest

HOME = pathlib.Path(__file__).resolve().parent.parent / "prototypes" / "antigravity-research"
spec = importlib.util.spec_from_file_location("antigravity_link", HOME / "link.py")
link = importlib.util.module_from_spec(spec)
spec.loader.exec_module(link)
bridge = link.bridge

READY = {"version": "1.6.4", "user_settings": {"useG1Credits": False}, "env": {},
         "confirmed": dict.fromkeys(("personal_login", "credits_off", "sandbox", "rules_loaded"), True)}
QUESTIONS = ["안내판의 글자 대비 기준은?", "참고할 만한 배치는?"]


class Link(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = pathlib.Path(folder.name)
        self.queue = bridge.Queue(self.root / "research.db")
        self.addCleanup(self.queue.close)

    def begin(self, **change):
        transport = link.RecordedCli(self.root / "runs", **{**READY, **change})
        request = bridge.make_request("합성: 안내판 디자인 레퍼런스 심층 조사", QUESTIONS)
        job, _ = self.queue.submit(request, transport)
        return transport, self.queue.tick(job["id"], transport)

    def record(self, job, name="opened", code="0", stderr=""):
        folder = self.root / "runs" / job["id"]
        (folder / "stdout.jsonl").write_text((HOME / "synthetic" / f"{name}.jsonl").read_text("utf-8"), "utf-8")
        (folder / "stderr.txt").write_text(stderr, "utf-8")
        (folder / "exit.txt").write_text(code, "utf-8")

    def test_recorded_run_goes_from_request_to_review(self):
        transport, job = self.begin()
        self.assertEqual(job["state"], "running")
        self.assertEqual(self.queue.tick(job["id"], transport)["state"], "running")  # nothing recorded yet
        self.record(job)
        job = self.queue.tick(job["id"], transport)
        self.assertEqual((job["state"], job["result"]["provider"]), ("completed", "antigravity-cli"), job["reason"])
        self.assertEqual(job["review"]["state"], "pending")  # arriving is not being verified

    def test_reserved_example_addresses_still_stop_approval(self):
        transport, job = self.begin()
        self.record(job)
        job = self.queue.tick(job["id"], transport)
        self.assertTrue([f for f in job["review"]["findings"] if f["stop"]])

    def test_search_only_run_stays_marked_down(self):
        transport, job = self.begin()
        self.record(job, "search-only")
        job = self.queue.tick(job["id"], transport)
        self.assertEqual(job["result"]["status"], "partial")
        self.assertEqual({c["confidence"] for c in job["result"]["claims"]}, {"unknown"})

    def test_paid_or_unconfirmed_setup_never_prepares(self):
        for change in ({"env": {"GEMINI_API_KEY": "synthetic"}}, {"user_settings": {}}, {"confirmed": {}}):
            _, job = self.begin(**change)
            self.assertEqual(job["state"], "blocked", change)
            self.assertFalse((self.root / "runs").exists())

    def test_denied_quota_and_killed_runs(self):
        for state, record in (("blocked", {"name": "denied"}),
                              ("blocked", {"code": "3", "stderr": "Quota limit reached"}),
                              ("failed", {"code": "killed"}), ("failed", {"code": "oops"})):
            transport, job = self.begin()
            self.record(job, **record)
            self.assertEqual(self.queue.tick(job["id"], transport)["state"], state, record)

    def test_commands_and_report(self):
        settings = self.root / "settings.json"
        settings.write_text('{"useG1Credits": false}', "utf-8")
        common = ["--store", str(self.root / "cli.db"), "--runs", str(self.root / "cli-runs")]

        def call(main, *args):
            with contextlib.redirect_stdout(io.StringIO()) as out:
                main([*common, *args] if main is link.main else ["--store", common[1], *args])
            return out.getvalue()
        made = json.loads(call(link.main, "new", "합성: 안내판 디자인 심층 조사", "--question", QUESTIONS[0],
                               "--question", QUESTIONS[1], "--cli-version", "1.6.4", "--user-settings", str(settings),
                               "--confirm", *READY["confirmed"]))
        self.assertEqual((made["state"], made["command"]["argv"][0]), ("running", "agy"))
        source = (HOME / "synthetic" / "opened.jsonl").read_text("utf-8")
        for name, text in (("stdout.jsonl", source), ("stderr.txt", ""), ("exit.txt", "0\n")):
            (self.root / "cli-runs" / made["id"] / name).write_text(text, "utf-8")
        self.assertEqual(json.loads(call(link.main, "collect", made["id"]))["state"], "completed")
        self.assertIn("antigravity-cli", call(bridge.main, "report", made["id"]))

    def test_contracts_are_the_same(self):
        self.assertEqual(json.loads((HOME / "contract" / "research_result.json").read_text("utf-8")),
                         json.loads((bridge.HERE / "schema" / "research_result.json").read_text("utf-8")))


if __name__ == "__main__":
    unittest.main()
