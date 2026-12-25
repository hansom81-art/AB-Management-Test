import concurrent.futures
import copy
import json
import os
import pathlib
import stat
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

ROOT = pathlib.Path(__file__).parents[1]
APP = ROOT / "prototypes" / "video-knowledge-archive"
sys.path.insert(0, str(APP))
import analyze  # noqa: E402
import archive  # noqa: E402
import exchange  # noqa: E402

START = 1_800_000_000
HOUR = 3600


class Case(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.base = pathlib.Path(folder.name)
        self.clock = START
        self.open()
        self.key = self.analysed(2)

    def open(self):
        """Also what a restart looks like: nothing but the files is carried over."""
        self.store = archive.Archive(self.base / "archive.db")
        self.box = exchange.Exchange(self.base / "box", self.store, clock=lambda: self.clock)

    def analysed(self, n):
        key = self.store.add(f"https://youtu.be/SYNTH-demo{n}")["id"]
        self.store.begin(key)
        analyze.run(self.store, analyze.Mock(), key)
        return key

    def real(self):
        """An analysis shaped like a real one. Its text is still made up."""
        self.store.take({**self.store.latest(self.key), "synthetic": False, "provider": "test-double"})

    def fails(self, code, work, *args):
        with self.assertRaises(archive.Bad) as caught:
            work(*args)
        self.assertEqual(caught.exception.code, code)

    def files(self, name):
        return sorted(p.name for p in (self.base / "box" / name).iterdir())

    def asked(self):
        """The request, read from the file like a reviewer in another program would."""
        [name] = self.files("outbox")
        return json.loads((self.base / "box" / "outbox" / name).read_text(encoding="utf-8"))

    def answer(self, original="not_opened", simulated=False, **review):
        form = self.asked()["answer_form"]
        form.update(original=original, simulated=simulated)
        form["review"].update(review)
        return form

    def put(self, body, name="answer.json", age=60):
        path = self.base / "box" / "inbox" / name
        path.write_bytes(body if type(body) is bytes else json.dumps(body, ensure_ascii=False).encode())
        os.utime(path, (self.clock - age, self.clock - age))
        return path

    def results(self):
        return [(r["result"], r["code"]) for r in self.box.sync()]

    def state(self):
        return self.box.status()[-1]["state"]

    def seen(self):
        return self.store.get(self.key)


class RoundTrip(Case):
    def test_request_carries_the_existing_contracts(self):
        sent = self.box.send(self.key)
        asked = self.asked()
        self.assertEqual(asked["request"], sent["request"])
        self.assertEqual(asked["packet"]["schema"], "video-packet/1")
        self.assertEqual(asked["packet"]["analysis"], self.store.latest(self.key))
        self.assertEqual(asked["answer_form"]["review"], asked["packet"]["answer"])
        archive.check(asked["answer_form"]["review"], "review")

    def test_simulated_review_is_applied_and_named_as_such(self):
        self.box.send(self.key)
        body = self.answer(simulated=True, decision="approved", notes="합성")
        body["review"]["claims"][0].update(check="disputed", source="https://example.org/study")
        self.put(body)
        self.assertEqual(self.results(), [("applied", None)])
        view = self.seen()
        self.assertEqual((view["state"], view["analysis"]["review"]["reviewer"]), ("approved", "모의 검수 (실제 검수 아님)"))
        self.assertEqual(view["analysis"]["claims"][0]["check"], "disputed")
        self.assertEqual((self.files("outbox"), self.files("inbox"), self.files("spool")), ([], [], []))

    def test_real_review_keeps_what_is_not_proven(self):
        self.real()
        self.box.send(self.key)
        self.put(self.answer("opened", decision="approved", notes="원문 의견"))
        self.assertEqual(self.results(), [("applied", None)])
        review = self.seen()["analysis"]["review"]
        self.assertEqual(review["reviewer"], "GPT (파일로 받음, 작성자 미확인, 원본 열람은 답의 주장)")
        self.assertEqual(review["notes"], "원문 의견")

    def test_rejection_needs_no_original(self):
        self.box.send(self.key)
        self.put(self.answer(decision="rejected"))
        self.assertEqual(self.results(), [("applied", None)])
        self.assertEqual(self.seen()["state"], "rejected")
        self.assertIn("원본 미열람", self.seen()["analysis"]["review"]["reviewer"])

    def test_separate_processes(self):
        """The command line program, with the reviewer in its own process."""
        done = subprocess.run([sys.executable, str(APP / "exchange.py"), "demo"], capture_output=True, text=True, timeout=60)
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertIn("applied", done.stdout)
        self.assertIn("실제 GPT와 Drive는 연결하지 않았습니다", done.stdout)


class Trust(Case):
    def test_approval_without_the_original_waits_for_the_owner(self):
        self.real()
        self.box.send(self.key)
        self.put(self.answer(decision="approved"))
        self.assertEqual(self.results(), [("held", "original_not_opened")])
        self.assertEqual((self.state(), self.seen()["state"]), ("held", "pending"))

    def test_simulated_review_never_touches_a_real_analysis(self):
        self.real()
        self.box.send(self.key)
        self.put(self.answer("opened", simulated=True, decision="approved"))
        self.assertEqual(self.results(), [("refused", "simulated")])
        self.assertEqual((self.state(), self.seen()["state"]), ("waiting", "pending"))

    def test_nobody_can_have_opened_a_made_up_video(self):
        self.box.send(self.key)
        for simulated in (True, False):
            self.put(self.answer("opened", simulated=simulated, decision="approved"))
            self.assertEqual(self.results(), [("refused", "false_original")])
        self.assertEqual(self.seen()["state"], "pending")

    def test_only_the_expected_reviewer_name(self):
        self.box.send(self.key)
        for name in ("사용자", "GPT ", "GPT (확인됨)", "Claude"):
            self.put(self.answer(reviewer=name))
            self.assertEqual(self.results(), [("refused", "reviewer")], name)
        self.assertEqual(self.seen()["state"], "pending")

    def test_owner_decision_is_not_overwritten(self):
        self.box.send(self.key)
        body = self.answer(simulated=True, decision="approved")
        self.store.decide(self.key, "rejected")
        self.put(body)
        self.assertEqual(self.results(), [("refused", "already_reviewed"), ("superseded", None)])
        self.assertEqual((self.state(), self.seen()["state"]), ("superseded", "rejected"))
        self.fails("already_reviewed", self.box.send, self.key)

    def test_analysis_without_the_original_is_not_sent(self):
        body = copy.deepcopy(self.store.latest(self.key))
        held = self.store.take({**body, "url": None, "model": "other"})["id"]
        self.fails("no_url", self.box.send, held)
        body["parts"][0]["content"]["basis"] = {"frames": False, "audio": False}
        self.store.take(body)
        self.fails("no_original", self.box.send, self.key)
        self.assertEqual((self.store.get(held)["state"], self.seen()["state"]), ("held", "pending"))
        self.assertEqual(self.files("outbox"), [])


class Matching(Case):
    def test_sending_twice_is_one_request(self):
        first = self.box.send(self.key)
        self.assertEqual(self.box.send(self.key), {**first, "created": False})
        self.assertEqual(len(self.files("outbox")), 1)

    def test_same_answer_twice(self):
        self.box.send(self.key)
        body = self.answer(simulated=True, decision="approved")
        self.put(body, "a.json")
        self.put(body, "b.json")
        self.assertEqual(self.results(), [("applied", None), ("duplicate", None)])
        # Asked again, a reviewer writes other notes at another time but means the same.
        self.put({**body, "review": {**body["review"], "notes": "다시 씀", "reviewed_at": "2026-12-26T00:00:00+00:00"}})
        self.assertEqual(self.results(), [("duplicate", None)])
        self.assertEqual(self.seen()["analysis"]["review"]["notes"], body["review"]["notes"])
        self.put({**body, "review": {**body["review"], "decision": "rejected"}})
        self.assertEqual(self.results(), [("refused", "closed")])
        self.assertEqual(self.seen()["state"], "approved")

    def test_ids_and_hash_must_all_match(self):
        self.box.send(self.key)
        good = self.answer()
        other = self.analysed(1)
        for body, code in (({**good, "request": "0" * 32}, "unknown_request"),
                           ({**good, "review": {**good["review"], "video": other}}, "mismatch"),
                           ({**good, "review": {**good["review"], "analysis": "0" * 64}}, "mismatch")):
            self.put(body)
            self.assertEqual(self.results(), [("refused", code)])
        self.assertEqual(self.state(), "waiting")

    def test_answer_to_an_older_analysis(self):
        self.box.send(self.key)
        old = self.answer(simulated=True, decision="approved")
        self.real()
        self.put(old)
        self.assertEqual(self.results(), [("refused", "stale"), ("stale", None)])
        self.assertEqual((self.state(), self.files("outbox")), ("stale", []))
        self.assertTrue(self.box.send(self.key)["created"])
        self.assertEqual(self.seen()["state"], "pending")

    def test_deleted_video_withdraws_its_request(self):
        self.box.send(self.key)
        self.store.delete(self.key)
        self.assertEqual(self.results(), [("stale", None)])
        self.assertEqual(self.files("outbox"), [])


class BadFiles(Case):
    def test_wrong_files_change_nothing_and_a_corrected_one_still_works(self):
        self.box.send(self.key)
        good = self.answer(simulated=True, decision="approved")
        lines = [
            (b'{"schema": "video-ex', "not_json"), (b"\xff\xfe", "not_json"), (b"[" * 100_000, "not_json"),
            (json.dumps({**good, "review": {**good["review"], "notes": "\ud800"}}).encode(), "not_json"),
            (b"x" * (exchange.LARGEST + 1), "too_large"), ([], "schema"), ({}, "schema"),
            (good["review"], "schema"), ({**good, "schema": "video-exchange-answer/2"}, "schema"),
            ({**good, "transcript": "자막"}, "schema"), ({**good, "original": True}, "schema"),
            ({**good, "review": {**good["review"], "decision": "maybe"}}, "schema"),
        ]
        unsourced = copy.deepcopy(good)
        unsourced["review"]["claims"][0]["check"] = "supported"
        for body, code in [*lines, (unsourced, "no_source")]:
            self.put(body)
            self.assertEqual(self.results(), [("refused", code)])
        self.assertEqual(len(self.files("refused")), len(lines) + 1)
        self.assertEqual((self.state(), self.seen()["state"]), ("waiting", "pending"))
        self.put(good)
        self.assertEqual(self.results(), [("applied", None)])

    def test_unfinished_and_odd_files_are_left_alone(self):
        self.box.send(self.key)
        body = self.answer(simulated=True, decision="approved")
        self.put(body, "answer.json.part")
        self.put(body, "just-now.json", age=0)
        outside = self.base / "outside.json"
        outside.write_text(json.dumps(body), encoding="utf-8")
        (self.base / "box" / "inbox" / "link.json").symlink_to(outside)
        (self.base / "box" / "inbox" / "folder.json").mkdir()
        self.assertEqual(self.results(), [])
        self.clock += 60
        self.assertEqual(self.results(), [("applied", None)])
        self.assertTrue(outside.exists())

    def test_request_file_is_never_seen_half_written(self):
        with mock.patch.object(exchange.os, "replace", side_effect=OSError):
            with self.assertRaises(OSError):
                self.box.send(self.key)
        self.assertEqual(self.files("outbox"), [])
        self.open()
        self.assertEqual(self.results(), [])
        self.assertEqual(self.asked()["packet"]["schema"], "video-packet/1")

    def test_folder_is_private_and_outside_any_repository(self):
        with self.assertRaises(PermissionError):
            exchange.Exchange(ROOT / "box", self.store)
        self.box.send(self.key)
        if os.name == "posix":
            for path in [self.base / "box", *(self.base / "box").rglob("*")]:
                self.assertEqual(stat.S_IMODE(path.stat().st_mode) & 0o077, 0, path)


class TwoCopies(Case):
    def test_running_twice_at_once_uses_an_answer_once(self):
        for turn in range(5):
            self.store.delete(self.key)
            self.box.sync()
            self.key = self.analysed(2)
            self.box.send(self.key)
            self.put(self.answer(simulated=True, decision="approved"))
            boxes = [exchange.Exchange(self.base / "box", self.store, clock=lambda: self.clock) for _ in range(4)]
            with concurrent.futures.ThreadPoolExecutor(4) as pool:
                found = [r["result"] for done in pool.map(lambda b: b.sync(), boxes) for r in done]
            self.assertEqual(found.count("applied"), 1, found)
            self.assertLessEqual(set(found), {"applied", "duplicate"})
            self.assertEqual((self.state(), self.files("spool")), ("applied", []))

    def test_file_taken_between_look_and_read_is_left_to_the_other_copy(self):
        self.box.send(self.key)
        self.put(self.answer(simulated=True, decision="approved"))
        other = exchange.Exchange(self.base / "box", self.store, clock=lambda: self.clock)
        read, raced = exchange.read, []

        def late(path, size):
            if not raced:  # The other copy finishes the same file first.
                raced.append(True)
                path.replace(self.base / "box" / "done" / path.name)
            return read(path, size)

        with mock.patch.object(exchange, "read", side_effect=late):
            self.assertEqual(other.sync(), [])
        self.assertEqual((raced, self.state()), ([True], "waiting"))


class Time(Case):
    def test_late_answers_and_limited_retries(self):
        for turn in range(exchange.ATTEMPTS):
            self.assertTrue(self.box.send(self.key)["created"])
            late = self.answer(simulated=True, decision="approved")
            self.clock += 25 * HOUR
            self.assertEqual(self.results(), [("timed_out", None)])
            self.assertEqual(self.files("outbox"), [])
            self.put(late)
            self.assertEqual(self.results(), [("refused", "late")])
        self.fails("attempts", self.box.send, self.key)
        self.assertEqual(self.seen()["state"], "pending")

    def test_answer_that_came_in_time_while_the_program_was_off(self):
        self.box.send(self.key)
        body = self.answer(simulated=True, decision="approved")
        self.clock += 25 * HOUR
        self.put(body, age=2 * HOUR)
        self.open()
        self.assertEqual(self.results(), [("applied", None)])


class Restart(Case):
    def test_waiting_and_finished_requests_survive(self):
        self.box.send(self.key)
        before, body = self.box.status(), self.answer(simulated=True, decision="approved")
        self.open()
        self.assertEqual(self.box.status(), before)
        self.put(body)
        self.assertEqual(self.results(), [("applied", None)])
        self.open()
        self.assertEqual(self.state(), "applied")
        self.put(body)
        self.assertEqual(self.results(), [("duplicate", None)])

    def crash_at(self, target, name, when):
        """Stops the program right before or right after one step."""
        real = getattr(target, name)

        def step(*args, **kwargs):
            if when == "after":
                real(*args, **kwargs)
            raise KeyboardInterrupt
        with mock.patch.object(target, name, step), self.assertRaises(KeyboardInterrupt):
            self.box.sync()
        self.open()

    def test_stopping_at_any_step_neither_loses_nor_repeats_an_answer(self):
        for n, (part, name, when, then) in enumerate((
                ("store", "review", "before", ("applied", None)), ("store", "review", "after", ("applied", None)),
                ("box", "settle", "before", ("applied", None)), ("box", "shelve", "before", ("duplicate", None)))):
            with self.subTest(name=name, when=when):
                self.store.delete(self.key)
                self.box.sync()
                self.key = self.analysed(2)
                self.box.send(self.key)
                self.put(self.answer(simulated=True, decision="approved"))
                self.crash_at(getattr(self, part), name, when)
                self.assertEqual(len(self.files("spool")), 1)
                self.assertEqual(self.results(), [then])
                self.assertEqual((self.state(), self.seen()["state"], self.files("spool")), ("applied", "approved", []))


class Shared(Case):
    """The folder stands in for one that Drive for desktop would sync; no Drive is involved."""

    def open(self):
        super().open()
        self.drive = self.base / "drive"
        for name in ("inbox", "outbox"):
            (self.drive / name).mkdir(parents=True, exist_ok=True)
        self.box = exchange.Exchange(self.base / "box", self.store, clock=lambda: self.clock, shared=self.drive)

    def there(self, name):
        return sorted(p.name for p in (self.drive / name).iterdir())

    def drop(self, body, name="answer.json", age=60):
        path = self.drive / "inbox" / name
        path.write_bytes(body if type(body) is bytes else json.dumps(body, ensure_ascii=False).encode())
        os.utime(path, (self.clock - age, self.clock - age))

    def turn(self):
        return [(r["result"], r["code"]) for r in self.box.turn()]

    def test_round_trip_leaves_the_answer_in_place(self):
        request = self.box.send(self.key)["request"]
        self.assertEqual(self.turn(), [])
        self.assertEqual(self.there("outbox"), [f"{request}.json"])
        self.assertEqual(json.loads((self.drive / "outbox" / f"{request}.json").read_text(encoding="utf-8")), self.asked())
        body = self.answer(decision="rejected")
        self.drop(body)
        self.assertEqual(self.turn(), [("applied", None)])
        self.assertEqual((self.there("outbox"), self.there("inbox")), ([], ["answer.json"]))
        self.open()
        self.assertEqual(self.turn(), [])
        self.drop(body, "answer (1).json")
        self.assertEqual(self.turn(), [("duplicate", None)])
        self.assertIn("원본 미열람", self.seen()["analysis"]["review"]["reviewer"])

    def test_half_synced_answer_is_taken_again_when_complete(self):
        self.box.send(self.key)
        body = json.dumps(self.answer(decision="rejected")).encode()
        self.drop(body[:100])
        self.assertEqual(self.turn(), [("refused", "not_json")])
        self.drop(body)
        self.assertEqual(self.turn(), [("applied", None)])

    def test_other_files_are_neither_touched_nor_followed(self):
        self.box.send(self.key)
        body = self.answer(decision="rejected")
        (self.drive / "outbox" / "someone-elses.json").write_text("{}", encoding="utf-8")
        outside = self.base / "outside.json"
        outside.write_text(json.dumps(body), encoding="utf-8")
        (self.drive / "inbox" / "link.json").symlink_to(outside)
        self.drop(b"x" * (exchange.LARGEST + 5), "big.json")
        self.assertEqual(self.turn(), [("refused", "too_large")])
        self.drop(body)
        self.assertEqual(self.turn(), [("applied", None)])
        self.assertEqual(self.there("outbox"), ["someone-elses.json"])

    def test_time_of_writing_counts_not_time_of_copying(self):
        self.box.send(self.key)
        body = self.answer(decision="rejected")
        self.clock += 25 * HOUR
        self.drop(body, age=2 * HOUR)
        self.assertEqual(self.turn(), [("applied", None)])

    def test_stopping_after_the_copy_repeats_nothing(self):
        self.box.send(self.key)
        self.drop(self.answer(decision="rejected"))
        with mock.patch.object(self.box, "sync", side_effect=KeyboardInterrupt), self.assertRaises(KeyboardInterrupt):
            self.box.turn()
        self.open()
        self.assertEqual((self.turn(), self.turn()), ([("applied", None)], []))

    def test_several_copies_at_once(self):
        self.box.send(self.key)
        self.drop(self.answer(decision="rejected"))
        boxes = [exchange.Exchange(self.base / "box", self.store, clock=lambda: self.clock, shared=self.drive) for _ in range(4)]
        with concurrent.futures.ThreadPoolExecutor(4) as pool:
            found = [r["result"] for done in pool.map(lambda b: b.turn(), boxes) for r in done]
        self.assertEqual(found, ["applied"])

    def test_private_folder_stays_apart(self):
        for shared in (self.base / "box", self.base / "box" / "in", self.base, ROOT / "box"):
            with self.assertRaises(PermissionError):
                exchange.Exchange(self.base / "box", self.store, shared=shared)

    def test_watch_survives_a_missing_folder(self):
        self.box.send(self.key)
        body, seen, waits = self.answer(decision="rejected"), [], []
        away = self.base / "away"

        def wait(_):
            waits.append(1)
            if len(waits) == 1:
                self.drive.rename(away)
            elif len(waits) == 3:
                away.rename(self.drive)
                self.drop(body)
            elif len(waits) == 4:
                raise KeyboardInterrupt
        with mock.patch.object(exchange, "show", seen.extend), self.assertRaises(KeyboardInterrupt):
            exchange.watch(self.box, 60, wait)
        self.assertEqual([(r["result"], r["code"]) for r in seen],
                         [("trouble", "no_shared_folder"), ("applied", None), ("recovered", None)])
        self.assertFalse(self.base.joinpath("drive", "spool").exists())

    def test_watch_command_picks_up_a_file_by_itself(self):
        """A separate process with the real clock: nobody runs anything after the file arrives."""
        self.clock = exchange.time.time()
        command = [sys.executable, str(APP / "exchange.py"), "--store", str(self.base / "archive.db"),
                   "--folder", str(self.base / "box"), "--shared", str(self.drive)]
        subprocess.run([*command, "send", self.key], check=True, capture_output=True, timeout=30)
        self.assertEqual(len(self.there("outbox")), 1)
        running = subprocess.Popen([*command, "watch", "--every", "1"], stdout=subprocess.PIPE, text=True)
        self.addCleanup(running.stdout.close)
        self.addCleanup(running.wait)
        self.addCleanup(running.kill)
        self.drop(self.answer(decision="rejected"), age=0)
        self.assertEqual(json.loads(running.stdout.readline())["result"], "applied")
        self.assertEqual(self.seen()["state"], "rejected")


if __name__ == "__main__":
    unittest.main()
