"""Every conversation below is made up. No real person's text may be added here."""
import itertools
import json
import os
import pathlib
import sqlite3
import stat
import subprocess
import sys
import tempfile
import unittest
import zipfile

ROOT = pathlib.Path(__file__).parents[1]
sys.path.insert(0, str(ROOT / "prototypes" / "journal"))
import journal  # noqa: E402
from journal import epoch  # noqa: E402

T1, T2, T3 = (epoch(f"2026-0{m}-28T00:00:00+09:00") for m in (3, 4, 5))


def chat(cid, *turns, current=None):
    """A ChatGPT-style tree. Each turn: (id, parent, author, time, text)."""
    nodes = {"root": {"id": "root", "message": None, "parent": None, "children": []}}
    for mid, parent, author, when, text in turns:
        nodes[mid] = {"id": mid, "parent": parent or "root", "children": [], "message": {
            "id": mid, "author": {"role": author}, "create_time": when and epoch(when),
            "content": {"content_type": "text", "parts": [text]}}}
    return {"conversation_id": cid, "mapping": nodes, "current_node": current or turns[-1][0]}


def one(cid, when, text):
    return chat(cid, (cid + "-m", None, "user", when, text))


class JournalTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = pathlib.Path(tmp.name)
        self.count = 0
        self.a = self.archive("a")

    def archive(self, name):
        a = journal.Archive(self.dir / name / "journal.db")
        self.addCleanup(a.close)
        a.grant("export")
        return a

    def file(self, *chats):
        self.count += 1
        path = self.dir / f"in{self.count}.json"
        path.write_text(json.dumps(list(chats), ensure_ascii=False))
        return path

    def load(self, taken, *chats, scope="full", a=None, source="export"):
        return (a or self.a).ingest(source, self.file(*chats), taken, scope)

    def texts(self, a=None, **kw):
        return [r["text"] for r in (a or self.a).timeline(**kw)]

    # --- storage and increments
    def test_fields_are_kept_apart_and_the_day_is_korean(self):
        self.load(T1, one("c", "2026-03-01T23:30:00+00:00", "산책을 시작할까?"))
        row = self.a.timeline()[0]
        self.assertEqual(row["day"], "2026-03-02")
        self.assertEqual((row["author"], row["refs"][0]["ref"]), ("user", "export/c/c-m"))
        trace = self.a.trace(row["refs"][0]["id"])
        self.assertEqual(trace["versions"][0]["hash"], journal.sha("산책을 시작할까?"))

    def test_same_file_twice_adds_nothing(self):
        path = self.file(one("c", "2026-03-01T09:00:00+09:00", "가"))
        self.assertEqual(self.a.ingest("export", path, T1, "full")["added"], 1)
        self.assertEqual(self.a.ingest("export", path, T1, "full")["status"], "already")

    def test_later_export_adds_only_new_messages(self):
        c1 = one("c", "2026-03-01T09:00:00+09:00", "가")
        self.load(T1, c1)
        got = self.load(T2, c1, one("d", "2026-04-01T09:00:00+09:00", "나"))
        self.assertEqual((got["added"], got["changed"]), (1, 0))

    def test_same_text_is_stored_once_but_each_day_is_kept(self):
        q = "아침에 집중하려면?"
        self.load(T1, one("c", "2026-03-01T09:00:00+09:00", q), one("d", "2026-03-09T09:00:00+09:00", q))
        self.assertEqual(self.a.db.execute("SELECT count(*) FROM content").fetchone()[0], 1)
        self.assertEqual([r["day"] for r in self.a.timeline()], ["2026-03-01", "2026-03-09"])
        self.assertEqual(self.a.repeats()[0]["days"], ["2026-03-01", "2026-03-09"])

    def test_same_message_from_two_sources_is_one_line_with_both_references(self):
        self.a.grant("inbox")
        self.load(T1, one("c", "2026-03-01T09:00:00+09:00", "가"))
        self.load(T1, {"conversation_id": "x", "messages": [
            {"id": "1", "author": "user", "created_at": "2026-03-01T09:00:00+09:00", "text": "가"}]},
            scope="partial", source="inbox")
        self.assertEqual([len(r["refs"]) for r in self.a.timeline()], [2])
        self.assertEqual(self.a.repeats(), [])

    # --- edits and deletions
    def test_edited_prompt_replaces_the_old_branch_but_history_remains(self):
        old = ("m1", None, "user", "2026-03-01T09:00:00+09:00", "처음 질문")
        new = ("m2", None, "user", "2026-03-01T09:05:00+09:00", "고친 질문")
        self.load(T1, chat("c", old))
        self.load(T2, chat("c", old, new))
        self.assertEqual(self.texts(), ["고친 질문"])
        self.assertEqual(self.texts(history=True), ["처음 질문", "고친 질문"])

    def test_same_id_with_new_text_becomes_a_version(self):
        self.load(T1, one("c", "2026-03-01T09:00:00+09:00", "가"))
        self.assertEqual(self.load(T2, one("c", "2026-03-01T09:00:00+09:00", "나"))["changed"], 1)
        self.assertEqual(self.texts(), ["나"])
        self.assertEqual(len(self.a.trace(1)["versions"]), 2)

    def test_deleted_at_source_is_hidden_only_by_a_full_export(self):
        c, d = one("c", "2026-03-01T09:00:00+09:00", "가"), one("d", "2026-03-02T09:00:00+09:00", "나")
        self.load(T1, c, d)
        self.load(T2, d, scope="partial")
        self.assertEqual(self.texts(), ["가", "나"])
        self.load(T3, d)
        self.assertEqual(self.texts(), ["나"])
        self.assertEqual(self.a.timeline(history=True)[0]["state"], "missing")

    def test_result_does_not_depend_on_import_order(self):
        c = lambda text: one("c", "2026-03-01T09:00:00+09:00", text)  # noqa: E731
        d = one("d", "2026-04-20T09:00:00+09:00", "나")
        e = one("e", "2026-03-05T09:00:00+09:00", "지운 것")
        steps = [(T1, (c("가"), e), "full"), (T2, (d,), "partial"), (T3, (c("가2"), d), "full"),
                 (T2 - 5, (c("가1"), e), "full")]
        seen = set()
        for n, order in enumerate(itertools.permutations(steps)):
            a = self.archive(f"o{n}")
            for taken, chats, scope in order:
                self.load(taken, *chats, scope=scope, a=a)
            seen.add(json.dumps([(r["day"], r["text"], r["state"]) for r in a.timeline(history=True)]))
        self.assertEqual(len(seen), 1, seen)

    def test_late_export_does_not_hide_newer_messages(self):
        self.load(T2, one("d", "2026-04-20T09:00:00+09:00", "새 대화"), scope="partial")
        self.load(T1, one("c", "2026-03-01T09:00:00+09:00", "가"))
        self.assertEqual(self.texts(), ["가", "새 대화"])

    def test_mass_disappearance_waits_for_the_user(self):
        chats = [one(f"c{i}", "2026-03-01T09:00:00+09:00", f"글 {i}") for i in range(20)]
        self.load(T1, *chats)
        got = self.load(T2, chats[0])
        self.assertEqual((got["status"], got["would_hide"], len(self.texts())), ("held", 19, 20))
        self.a.confirm(got["run"])
        self.assertEqual(self.texts(), ["글 0"])

    def test_purge_erases_text_everywhere_and_never_returns(self):
        c = one("c", "2026-03-01T09:00:00+09:00", "지울 비밀 문장")
        self.load(T1, c)
        self.a.mark(1, "비밀", "성찰")
        self.a.add_inference({"text": "추론", "evidence": [{"id": 1, "quote": "비밀"}]})
        self.a.purge(1)
        self.load(T2, c)
        self.assertEqual((self.texts(history=True), self.a.marks(), self.a.inferences()), ([], [], []))
        self.a.close()
        raw = b"".join(p.read_bytes() for p in (self.dir / "a").iterdir())
        self.assertNotIn("비밀".encode(), raw)

    # --- failures
    def test_one_bad_conversation_is_recorded_and_retried(self):
        good, bad = one("c", "2026-03-01T09:00:00+09:00", "가"), one("d", "2026-03-02T09:00:00+09:00", "나")
        self.load(T1, good, bad)
        broken = json.loads(json.dumps(bad))
        broken["current_node"] = "nowhere"
        path = self.file(good, broken)
        got = self.a.ingest("export", path, T2, "full")
        self.assertEqual((got["status"], got["failed"]), ("incomplete", 1))
        self.assertEqual(self.texts(), ["가", "나"], "an incomplete export must not hide anything")
        path.write_text(json.dumps([good, bad]))
        self.assertEqual(self.a.ingest("export", path, T2, "full")["status"], "done")

    def test_retry_of_the_same_file_after_the_parser_is_fixed(self):
        path = self.file(one("c", "2026-03-01T09:00:00+09:00", "가"))
        real = journal.parse_conversation
        self.addCleanup(setattr, journal, "parse_conversation", real)
        journal.parse_conversation = lambda c: {}["boom"]
        self.assertEqual(self.a.ingest("export", path, T1, "full")["status"], "incomplete")
        journal.parse_conversation = real
        self.assertEqual(self.a.ingest("export", path, T1, "full")["status"], "done")
        self.assertEqual(self.a.failures(), [])

    def test_failure_records_contain_no_conversation_text(self):
        self.load(T1, {"conversation_id": "c", "messages": [{"비밀 문장": 1}]}, scope="partial")
        dump = json.dumps([self.a.failures(), self.a.audit()], ensure_ascii=False)
        self.assertIn("KeyError", dump)
        self.assertNotIn("비밀", dump)

    def test_inbox_scan_picks_up_new_files_and_retries_half_copied_ones(self):
        box = self.dir / "box"
        box.mkdir()
        body = json.dumps([one("c", "2026-03-01T09:00:00+09:00", "가")])
        (box / "20260328-0900-full.json").write_text(body[:40])
        (box / "memo.txt").write_text("x")
        got = self.a.scan("export", box)
        self.assertEqual([(g["file"], g["status"]) for g in got],
                         [("20260328-0900-full.json", "failed"), ("memo.txt", "ignored")])
        (box / "20260328-0900-full.json").write_text(body)
        self.assertEqual(len(self.a.failures()), 1)
        self.assertEqual(self.a.scan("export", box)[0]["status"], "done")
        self.assertEqual(self.a.failures(), [])
        self.assertEqual(self.a.scan("export", box)[0]["status"], "already")

    def test_zip_with_numbered_files(self):
        path = self.dir / "e.zip"
        with zipfile.ZipFile(path, "w") as z:
            z.writestr("conversations-000.json", json.dumps([one("c", "2026-03-01T09:00:00+09:00", "가")]))
            z.writestr("conversations-001.json", json.dumps([one("d", "2026-03-02T09:00:00+09:00", "나")]))
            z.writestr("user.json", "{}")
        self.assertEqual(self.a.ingest("export", path, T1, "full")["added"], 2)

    def test_skipped_content_is_counted_not_silently_lost(self):
        c = chat("c", ("s", None, "system", None, "x"), ("m", "s", "user", "2026-03-01T09:00:00+09:00", "사진"))
        c["mapping"]["m"]["message"]["content"] = {"content_type": "multimodal_text", "parts": [{"image": 1}, "사진"]}
        got = self.load(T1, c)
        self.assertEqual((got["added"], got["skipped"]), (1, 1))
        self.assertEqual(self.a.timeline()[0]["omitted"], 1)

    def test_unknown_author_is_reported_not_dropped(self):
        for author in (None, "robot"):
            got = self.load(T1, {"conversation_id": f"c{author}", "messages": [
                {"id": "1", "author": author, "created_at": "2026-03-01T09:00:00+09:00", "text": "가"}]})
            self.assertEqual((got["status"], got["added"]), ("incomplete", 0))

    # --- access and audit
    def test_no_grant_no_ingest(self):
        self.a.revoke("export")
        with self.assertRaises(PermissionError):
            self.load(T1, one("c", "2026-03-01T09:00:00+09:00", "가"))
        self.assertEqual(self.a.audit()[-1]["action"], "ingest-denied")

    def test_audit_cannot_be_rewritten(self):
        for sql in ("DELETE FROM audit", "UPDATE audit SET action='x'"):
            with self.assertRaises(sqlite3.DatabaseError):
                self.a.db.execute(sql)

    def test_refuses_to_store_inside_a_git_repository(self):
        with self.assertRaises(PermissionError):
            journal.Archive(ROOT / "journal.db")
        self.assertFalse((ROOT / "journal.db").exists())

    def test_files_are_private_and_shared_folders_are_refused(self):
        mode = stat.S_IMODE(os.stat(self.dir / "a" / "journal.db").st_mode)
        self.assertEqual(mode, 0o600)
        shared = self.dir / "shared"
        shared.mkdir()
        shared.chmod(0o755)
        with self.assertRaises(PermissionError):
            journal.Archive(shared / "journal.db")

    # --- facts, marks, inferences
    def test_compare_reports_counts_and_quotes_only(self):
        self.a.set_topic("운동", ["산책", "달리기"])
        self.load(T3, one("c", "2026-03-01T09:00:00+09:00", "산책이 힘들다"),
                  one("d", "2026-05-01T09:00:00+09:00", "달리기를 늘릴까?"),
                  one("e", "2026-05-02T09:00:00+09:00", "산책 코스 추천"))
        got = self.a.compare("운동", ("2026-03-01", "2026-03-31"), ("2026-05-01", "2026-05-31"))
        self.assertEqual((got["before"]["days"], got["after"]["days"]), (1, 2))
        self.assertEqual(got["after"]["first"]["text"], "달리기를 늘릴까?")
        self.assertEqual(got["kind"], "fact")

    def test_mark_must_quote_the_original(self):
        self.load(T1, one("c", "2026-03-01T09:00:00+09:00", "천천히 가도 된다"))
        with self.assertRaises(ValueError):
            self.a.mark(1, "빨리 가도 된다", "")
        self.a.mark(1, "천천히", "서두르지 말자")
        self.assertEqual(self.a.marks()[0]["reflection"], "서두르지 말자")
        self.load(T2, one("c", "2026-03-01T09:00:00+09:00", "바뀜"))
        self.assertTrue(self.a.marks()[0]["source_changed"])

    def test_marks_can_be_found_again_by_the_users_own_label(self):
        self.load(T1, one("c", "2026-03-01T09:00:00+09:00", "천천히 가도 된다"))
        self.a.mark(1, "천천히", "", label="지칠 때")
        self.a.mark(1, "된다", "")
        self.assertEqual([m["quote"] for m in self.a.marks("지칠 때")], ["천천히"])
        self.assertEqual(len(self.a.marks()), 2)

    def test_same_passage_on_different_days_is_linked_not_merged(self):
        self.load(T1, one("c", "2026-03-01T09:00:00+09:00", "시편 23편이 왜 위로가 될까?"),
                  one("d", "2026-03-09T09:00:00+09:00", "시편 23:1 의 목자는 무슨 뜻?"),
                  one("e", "2026-03-10T09:00:00+09:00", "요한일서 4장 8절과 요한복음 3:16 비교"),
                  one("f", "2026-03-11T09:00:00+09:00", "회의는 3:16에 시작"))
        got = {p["passage"]: p for p in self.a.passages()}
        self.assertEqual(set(got), {"시편 23", "요한일서 4", "요한복음 3"})
        self.assertEqual(got["시편 23"]["days"], ["2026-03-01", "2026-03-09"])
        self.assertEqual(got["시편 23"]["cited"], ["시편 23", "시편 23:1"])
        self.assertEqual(len(self.a.timeline()), 4)

    def test_view_is_plain_json_with_facts_and_inferences_apart(self):
        self.load(T1, one("c", "2026-03-01T09:00:00+09:00", "산책이 힘들다"))
        view = json.loads(json.dumps(self.a.view()))
        self.assertEqual(set(view), {"timeline", "repeats", "passages", "marks", "inferences"})

    def test_inference_needs_evidence_and_may_not_score_or_diagnose(self):
        self.load(T1, one("c", "2026-03-01T09:00:00+09:00", "산책이 힘들다"))
        ev = [{"id": 1, "quote": "산책"}]
        bad = [{"text": "추론", "evidence": []},
               {"text": "추론", "evidence": [{"id": 1, "quote": "없는 말"}]},
               {"text": "추론", "evidence": [{"id": 99, "quote": "산책"}]},
               {"text": "추론", "evidence": ev, "score": 3},
               {"text": "추론", "evidence": ev, "kind": "fact"},
               {"text": "성실성 80점", "evidence": ev},
               {"text": "이것이 하나님의 뜻이다", "evidence": ev},
               {"text": "당신은 게으른 사람입니다", "evidence": ev}]
        for item in bad:
            with self.subTest(item), self.assertRaises(ValueError):
                self.a.add_inference(item)
        self.a.add_inference({"text": "산책 빈도를 고민하는 것으로 보인다", "evidence": ev})
        self.assertEqual((self.a.inferences()[0]["kind"], self.a.inferences()[0]["stale"]), ("inference", False))
        self.load(T2, one("c", "2026-03-01T09:00:00+09:00", "바뀜"))
        self.assertTrue(self.a.inferences()[0]["stale"])

    def test_demo_runs(self):
        out = subprocess.run([sys.executable, str(ROOT / "prototypes/journal/journal.py")],
                             capture_output=True, text=True, check=True).stdout
        self.assertIn("합성 데이터", out)
        self.assertIn("[추론]", out)


if __name__ == "__main__":
    unittest.main()
