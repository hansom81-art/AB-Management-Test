"""Synthetic runs only: no CLI, no network, no account."""
import ast
import copy
import datetime as dt
import importlib.util
import json
import pathlib
import tempfile
import unittest

HOME = pathlib.Path(__file__).resolve().parent.parent / "prototypes" / "antigravity-research"
spec = importlib.util.spec_from_file_location("antigravity_adapter", HOME / "adapter.py")
adapter = importlib.util.module_from_spec(spec)
spec.loader.exec_module(adapter)

NOW = dt.datetime(2026, 12, 25, tzinfo=dt.timezone.utc)
REQUEST = json.loads((HOME / "synthetic" / "request.json").read_text("utf-8"))


def events(name="opened"):
    return [json.loads(line) for line in (HOME / "synthetic" / f"{name}.jsonl").read_text("utf-8").splitlines()]


def run(items, stderr="", code=0, **more):
    text = items if isinstance(items, str) else "\n".join(json.dumps(e, ensure_ascii=False) for e in items)
    return adapter.read_run(REQUEST, text, stderr, code, NOW, **more)


class Results(unittest.TestCase):
    def test_opened_run_is_complete_and_fits_the_contract_of_pr71(self):
        out = run(events())
        self.assertEqual(out["state"], "completed", out["reason"])
        self.assertEqual(out["result"]["status"], "complete")
        self.assertEqual(out["evidence"], {"searches": 1, "opened_pages": 2, "sources": {"S1": "opened", "S2": "opened"}})
        self.assertEqual(out["result"]["designs"][0]["commercial_use"], "allowed")
        adapter.conform(out["result"], adapter.CONTRACT)

    def test_search_without_opening_is_marked_down(self):
        out = run(events("search-only"))
        self.assertEqual((out["state"], out["result"]["status"]), ("completed", "partial"))
        self.assertEqual({c["confidence"] for c in out["result"]["claims"]}, {"unknown"})
        self.assertEqual(out["result"]["designs"][0]["commercial_use"], "unknown")
        self.assertIn("S1, S2", out["result"]["uncertainties"][0])

    def test_made_up_address_is_named(self):
        items = events()
        items[-1]["structured_output"]["sources"][0]["url"] = "https://standards.example/made-up"
        out = run(items)
        self.assertEqual(out["evidence"]["sources"], {"S1": "none", "S2": "opened"})
        self.assertIn("지어낸", out["result"]["uncertainties"][0])

    def test_link_on_an_opened_page_is_not_opened(self):
        items = events()
        items[3] = copy.deepcopy(items[2])
        items[3]["tool_info"]["output"] = "https://gallery.example/signs/7"
        self.assertEqual(run(items)["evidence"]["sources"]["S2"], "seen")

    def test_failed_or_empty_read_is_not_opened(self):
        for change in ({"output": ""}, {"error": {"type": "TOOL_ERROR"}}):
            items = events()
            items[2]["tool_info"].update(change)
            self.assertEqual(run(items)["evidence"]["sources"]["S1"], "seen", change)

    def test_nested_event_shape_reads_the_same(self):
        flat = events()
        nested = [{"event": e["event"], e["event"]: {k: v for k, v in e.items() if k != "event"}} for e in flat]
        self.assertEqual(run(nested), run(flat))

    def test_checkpoint_step_from_the_official_example_is_not_a_tool(self):
        items = events()
        items.insert(3, {"event": "step_update", "step_update": {"step_index": 4, "state": "DONE", "step_type": "checkpoint"}})
        self.assertEqual(run(items), run(events()))

    def test_real_search_step_has_no_output(self):
        items = events("search-only")
        del items[1]["tool_info"]["output"]  # the shape 1.6.4 gave on 2026-12-25
        out = run(items)
        self.assertEqual((out["state"], out["evidence"]["searches"]), ("completed", 1))
        self.assertEqual(set(out["evidence"]["sources"].values()), {"none"})
        self.assertEqual({c["confidence"] for c in out["result"]["claims"]}, {"unknown"})

    def test_finish_step_and_written_out_question_from_a_real_run(self):
        items = events()
        items.insert(4, {"event": "step_update", "step_update": {"state": "DONE", "step_type": "finish"}})
        claims = items[-1]["structured_output"]["claims"]
        claims[0]["question"], claims[1]["question"] = "Q1. 합성 질문?", "질문 2"
        self.assertEqual(run(items), run(events()))
        claims[0]["question"] = "합성 질문?"
        self.assertEqual(run(items)["state"], "failed")

    def test_uncertainties_stay_within_the_limit(self):
        items = events("search-only")
        items[-1]["structured_output"]["uncertainties"] = ["합성"] * 50
        out = run(items)["result"]
        adapter.conform({**out, "provider": "mock"}, adapter.CONTRACT)


class Refusals(unittest.TestCase):
    def check(self, out, state, words):
        self.assertEqual(out["state"], state)
        self.assertRegex(out["reason"], words)
        self.assertIsNone(out["result"])

    def test_denied_tool_with_success_and_exit_zero(self):
        self.check(run(events("denied")), "blocked", "권한")
        self.check(run(events(), stderr="read_url was denied; add it under permissions.allow"), "blocked", "권한")

    def test_exit_codes_timeout_and_quota(self):
        self.check(run("", stderr="AGY_ERROR: {}", code=3), "failed", "코드 3")
        self.check(run("", stderr="Quota limit reached for me@synthetic.example", code=3), "blocked", "한도")
        self.assertNotIn("@", run("", stderr="Quota limit reached for me@synthetic.example", code=3)["reason"])
        self.check(run(events(), killed=True), "failed", "제한 시간")
        items = events()
        items[-1]["finished_reason"] = "print_timeout"
        self.check(run(items), "failed", "중간에")

    def test_other_status(self):
        items = events()
        items[-1]["status"] = "ERROR"
        self.check(run(items), "failed", "상태: ERROR")

    def test_any_other_tool_even_if_it_failed(self):
        for name, state in (("run_command", "DONE"), ("write_to_file", "ERROR"), ("browser_subagent", "ACTIVE")):
            items = events()
            items.insert(2, {"event": "step_update", "state": state, "step_type": "tool", "tool_name": name})
            self.check(run(items), "blocked", name)
        items.insert(2, {"event": "step_update", "state": "DONE", "step_type": "subagent"})
        self.check(run(items), "blocked", "subagent")

    def test_answer_from_memory(self):
        items = events()
        self.check(run([items[0], items[-1]]), "failed", "기억")

    def test_broken_streams(self):
        items = events()
        text = "\n".join(json.dumps(e) for e in items)
        self.check(run(text[:-20]), "failed", "끊겼")
        self.check(run(items[:-1]), "failed", "최종 결과")
        self.check(run([*items, items[-1]]), "failed", "최종 결과")
        self.check(run(""), "failed", "최종 결과")
        self.check(run([{"event": "new_kind"}, *items]), "failed", "모르는 종류")

    def test_missing_or_wrong_content(self):
        def changed(change):
            items = events()
            change(items[-1])
            return run(items)
        self.check(changed(lambda r: r.pop("structured_output")), "failed", "구조화된")
        self.check(changed(lambda r: r["structured_output"].pop("claims")), "failed", "형식 오류")
        self.check(changed(lambda r: r["structured_output"].update(claims=[])), "failed", "주장이 없음")
        self.check(changed(lambda r: r["structured_output"].update(run="rm")), "failed", "형식 오류")
        self.check(changed(lambda r: r["structured_output"]["claims"][0].update(source_ids=["S9"])), "failed", "목록에 없는")
        self.check(changed(lambda r: r["structured_output"]["claims"][0].update(question=3)), "failed", "질문 번호")
        self.check(changed(lambda r: r["structured_output"]["claims"][1].update(id="C1")), "failed", "겹침")


class Before(unittest.TestCase):
    CONFIRMED = {"personal_login": True, "credits_off": True, "sandbox": True, "rules_loaded": True}

    def test_preflight_blocks_every_paid_path_and_every_silence(self):
        ready = {"useG1Credits": False}
        self.assertEqual(adapter.preflight("1.6.4", ready, {}, self.CONFIRMED), [])
        self.assertEqual(len(adapter.preflight("1.6.4", ready, {}, {})), 4)
        for version in ("1.6.1", "1.5.31", "unknown"):
            self.assertEqual(len(adapter.preflight(version, ready, {}, self.CONFIRMED)), 1)
        for saved in ({}, {"useG1Credits": True}, {**ready, "modelProvider": "gemini"}):
            self.assertEqual(len(adapter.preflight("1.6.4", saved, {}, self.CONFIRMED)), 1)
        found = adapter.preflight("1.6.4", ready, {"GEMINI_API_KEY": "synthetic-value"}, self.CONFIRMED)
        self.assertEqual(len(found), 1)
        self.assertNotIn("synthetic-value", found[0])

    def test_settings_deny_everything_but_reading_the_web(self):
        made = adapter.settings(REQUEST)
        self.assertIs(made["useG1Credits"], False)
        self.assertEqual(made["permissions"]["allow"], ["read_url(*)"])
        for action in ("command", "write_file", "read_file", "mcp", "execute_url"):
            self.assertIn(f"{action}(*)", made["permissions"]["deny"])
        self.assertIn("read_url(blocked.example)", made["permissions"]["deny"])
        only = {**REQUEST, "sources": {"prefer_primary": True, "allow": ["one.example"], "block": []}}
        self.assertEqual(adapter.settings(only)["permissions"]["allow"], ["read_url(one.example)"])

    def test_prepare_isolates_and_refuses_a_second_time(self):
        with tempfile.TemporaryDirectory() as root:
            made = adapter.prepare(REQUEST, root)
            self.assertEqual(list(pathlib.Path(made["cwd"]).iterdir()), [])
            self.assertIn("--sandbox", made["argv"])
            self.assertIn("--print-timeout", made["argv"])
            self.assertNotIn("--dangerously-skip-permissions", made["argv"])
            with self.assertRaises(FileExistsError):
                adapter.prepare(REQUEST, root)
            with self.assertRaises(adapter.Invalid):
                adapter.prepare({**REQUEST, "id": "../x"}, root)
        with self.assertRaises(PermissionError):
            adapter.prepare(REQUEST, HOME)

    def test_adapter_cannot_run_or_connect(self):
        tree = ast.parse((HOME / "adapter.py").read_text("utf-8"))
        names = {a.name for n in ast.walk(tree) if isinstance(n, ast.Import) for a in n.names}
        names |= {n.module for n in ast.walk(tree) if isinstance(n, ast.ImportFrom)}
        self.assertEqual(names, {"copy", "datetime", "json", "pathlib", "re", "sys", "urllib.parse"})


if __name__ == "__main__":
    unittest.main()
