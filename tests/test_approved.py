"""The list of final approved designs (#167): one current version, drafts and look-alikes never pass for it."""
import contextlib
import copy
import io
import json
import re
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import approved  # noqa: E402

OLD = "516fa1cb2cf242346be05c2918da993c2d834265dade7985b08a4f1c6e4ee3f1"


def logo(project):
    """The current one, whichever version that is: an approval on the phone (#250) must not break the tests."""
    return next(i["sha256"] for i in approved.load() if i["state"] == "approved" and (i["project"], i["asset"]) == (project, "logo"))


class Registered(unittest.TestCase):
    def setUp(self):
        self.items = approved.load()

    def test_the_list_is_sound(self):
        self.assertEqual(approved.problems(self.items), [])

    def test_any_way_of_asking_leads_to_the_latest_logo_and_sets_the_old_one_apart(self):
        for words in (["AB WORKSPACE", "로고"], ["ab", "workspace", "logo"], ["평행사변형"], ["ab", "삼각형"]):
            with self.subTest(words):
                answer = approved.find(self.items, words)
                self.assertEqual([i["sha256"] for i in answer["current"]], [logo("ab-workspace")])
                self.assertIn(OLD, [i["sha256"] for i in answer["do_not_use"]])

    def open(self, *words):
        return approved.choose(self.items, words, approved.load(approved.WANTED))

    def test_open_names_only_the_one_checked_original(self):
        for words, sha in ((["NEXUS", "최종", "로고"], logo("nexus")), (["ab workspace", "로고"], logo("ab-workspace")), (["BCH", "로고"], logo("bch"))):
            code, answer = approved.choose(self.items, words)
            self.assertEqual((code, approved.digest(answer["path"])), (0, sha))

    def test_an_older_logo_is_not_named_while_the_latest_approved_original_is_missing(self):  # 244
        item = next(i for i in self.items if i["id"] == "nexus/logo@2")
        want = {"project": "nexus", "asset": "logo", "describe": "NEXUS 로고", "covers": None, "reason": "", "issue": ""}
        code, answer = approved.choose([{**item, "state": "approved"}], ["nexus", "로고"], [want])
        self.assertEqual((code, answer["decision"], answer["in_use"]), (3, "newer_missing", "nexus/logo@2"))
        self.assertNotIn("path", answer)

    def test_a_set_of_logos_is_never_answered_with_single_or_older_ones(self):
        for words in ("3종 합본", "최종 승인 3종 로고", "세 가지 로고", "NEXUS AB BCH 로고", "합본", "두 브랜드 합본", "BCH UI"):
            with self.subTest(words):
                code, answer = self.open(*words.split())
                self.assertEqual((code, answer["decision"]), (3, "missing"))
                self.assertNotIn("path", answer)
        self.assertEqual(self.open("로고")[1]["decision"], "ambiguous")

    def test_a_missing_set_names_the_logos_approved_one_by_one(self):  # 191
        _, answer = self.open("3종", "로고")
        self.assertEqual({i.split("@")[0] for i in answer["approved_separately"]}, {"nexus/logo", "ab-workspace/logo", "bch/logo"})
        for name in answer["approved_separately"]:
            item = next(i for i in self.items if i["id"] == name)
            self.assertEqual((item["state"], self.open(item["project"], "로고")[0]), ("approved", 0))
        self.assertNotIn("approved_separately", self.open("BCH", "UI")[1])

    def test_what_is_missing_is_listed_once(self):
        wanted = approved.load(approved.WANTED)
        self.assertEqual(len({(w["project"], w["asset"]) for w in wanted}), len(wanted))
        for want in wanted:
            self.assertEqual(set(want), {"project", "asset", "describe", "covers", "reason", "issue"})

    def test_nothing_found_is_not_silent(self):
        with contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(approved.main(["find", "없는자산"]), 3)

    def test_confirmed_words(self):
        now = {i["asset"]: i["value"] for i in self.items if i["project"] == "ab-workspace" and i["state"] == "approved"}
        self.assertEqual((now["home-subtitle"], now["team-abbreviation"]), ("AI FACILITY CREW", "ASC"))

    def test_every_ai_is_led_to_the_list(self):
        for name in ("AGENTS.md", "docs/collaboration.md", ".claude/skills/app-design/SKILL.md"):
            self.assertIn("approved-assets", (ROOT / name).read_text(encoding="utf-8"), name)
        skill = (ROOT / ".claude/skills/approved-assets/SKILL.md").read_text(encoding="utf-8")
        self.assertRegex(skill, r"(?s)\A---\nname: approved-assets\ndescription: .+?\n---\n")
        for command in re.findall(r"approved\.py (\w+)", skill + (ROOT / "docs/approved-assets.md").read_text(encoding="utf-8")):
            self.assertIn(command, ("find", "open", "verify", "add", "kept", "got", "audit", "check", "drafts", "approve"))


class Changing(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.real, self.fake = self.root / "real.png", self.root / "fake.png"
        self.real.write_bytes(b"approved picture")
        self.fake.write_bytes(b"approved picture, drawn again")
        self.items = []
        self.add("first", "0" * 64, "2026-01-01")

    def add(self, describe, sha, day=None, **more):
        return approved.add(self.items, "app", "logo", describe, source="Drive", sha256=sha, approved_on=day,
                            evidence=day and "https://example.org/1", **more)

    def states(self):
        return [i["state"] for i in self.items]

    def test_draft_never_replaces_and_a_new_approval_keeps_the_old_one(self):
        self.add("draft", approved.digest(self.fake), draft=True)
        self.assertEqual(self.states(), ["approved", "draft"])
        self.assertEqual(approved.verify(self.items, self.fake)[0], False)
        self.add("second", approved.digest(self.real), "2026-01-02")
        self.assertEqual(self.states(), ["superseded", "draft", "approved"])
        self.assertEqual(self.items[2]["replaces"], "app/logo@1")
        self.assertEqual(approved.problems(self.items, self.root), [])

    def test_refused_without_an_approval_or_with_an_older_or_the_same_one(self):
        for sha, day in (("1" * 64, None), ("1" * 64, "2025-12-31"), ("0" * 64, "2026-01-02")):
            with self.subTest(sha=sha, day=day), self.assertRaises(approved.Refused):
                self.add("x", sha, day)
        self.assertEqual(self.states(), ["approved"])

    def test_only_the_exact_original_is_kept(self):
        item = self.add("second", approved.digest(self.real), "2026-01-02")
        with self.assertRaises(approved.Refused):
            approved.got(self.items, item["id"], self.fake, self.root)
        self.assertIsNone(item["file"])
        self.assertIn("미확보", approved.find(self.items, ["app"])["current"][0]["original"])
        approved.got(self.items, item["id"], self.real, self.root)
        self.assertEqual(approved.verify(self.items, self.root / item["file"])[0], True)
        self.assertEqual(approved.verify(self.items, self.fake)[1]["decision"], "unknown")
        (self.root / item["file"]).write_bytes(b"changed later")
        self.assertTrue(approved.problems(self.items, self.root))

    def test_an_original_in_the_shared_folder_is_not_called_missing(self):
        item = self.add("second", "1" * 64, "2026-01-02")
        self.assertIn("미확보", approved.original(item))
        item["source"] = "ChatGPT Library x.png"
        self.assertIn("미확보", approved.original(item))
        item["source"] = "https://drive.google.com/file/d/abc/view"
        self.assertNotIn("미확보", approved.original(item))
        self.assertIn("got", approved.original(item))

    def test_a_damaged_list_is_not_saved(self):
        self.add("second", "1" * 64, "2026-01-02")
        path = self.root / "list.json"
        two, gone, unnamed = (copy.deepcopy(self.items) for _ in range(3))
        two[0]["state"] = "approved"
        del gone[0]
        unnamed[1]["evidence"] = None
        for items in (two, gone, unnamed):
            with self.assertRaises(approved.Refused):
                approved.save(items, self.root, path)
        self.assertFalse(path.exists())
        approved.save(self.items, self.root, path)
        self.assertEqual(json.loads(path.read_text(encoding="utf-8")), self.items)

    def test_a_private_original_is_opened_only_after_a_check(self):
        item = self.add("second", approved.digest(self.real), "2026-01-02")
        look = lambda: approved.choose(self.items, ["app"], root=self.root)  # noqa: E731
        self.assertEqual((look()[0], look()[1]["decision"]), (3, "no_original"))
        with self.assertRaises(approved.Refused):
            approved.kept(self.items, item["id"], self.fake, "d" * 33)
        approved.kept(self.items, item["id"], self.real, "d" * 33, "2026-01-03")
        self.assertEqual(approved.problems(self.items, self.root), [])
        code, answer = look()
        self.assertEqual((code, answer["vault"]), (5, "d" * 33))
        self.assertNotIn("path", answer)
        approved.got(self.items, item["id"], self.real, self.root)
        self.assertEqual(look()[0], 0)
        (self.root / item["file"]).write_bytes(b"changed later")
        self.assertEqual((look()[0], "path" in look()[1]), (4, False))
        self.assertFalse(approved.verify(self.items, self.real, "app/logo@1")[0])
        self.assertTrue(approved.verify(self.items, self.real, "app/logo@2")[0])


class Drafts(unittest.TestCase):
    """A draft is offered only while it was made from the current version, and only the user's own approval promotes it (#243)."""
    add, states = Changing.add, Changing.states

    def setUp(self):
        Changing.setUp(self)
        self.old = self.root / "design/approved/app-logo-2.png"
        base = self.add("base", approved.digest(self.real), "2026-01-02")
        approved.got(self.items, base["id"], self.real, self.root)
        self.draft = self.add("red", approved.digest(self.fake), draft=True, parent=base["id"], edit={"regions": ["gem"], "color": "red"})
        approved.got(self.items, self.draft["id"], self.fake, self.root)

    def approve(self, body="승인", app="chatgpt-codex-connector"):
        raw = {"user": {"login": approved.OWNER}, "performed_via_github_app": {"slug": app}, "body": f"{body} {self.draft['sha256']}",
               "created_at": "2026-01-03T01:00:00Z"}
        return approved.approve(self.items, self.draft["id"], "2026-01-03", f"https://github.com/{approved.REPO}/issues/9", self.root, lambda path: raw)

    def test_a_draft_is_shown_as_a_draft_and_never_opened_as_final(self):
        self.assertEqual(self.draft["file"], "design/drafts/app-logo-3.png")
        code, answer = approved.drafts(self.items, ["최종", "시안"], self.root)
        self.assertEqual((code, answer["decision"], answer["drafts"][0]["id"]), (0, "draft", "app/logo@3"))
        self.assertEqual(approved.choose(self.items, ["app"], root=self.root)[1]["id"], "app/logo@2")
        self.assertEqual(approved.problems(self.items, self.root), [])
        (self.root / self.draft["file"]).write_bytes(b"changed")
        self.assertEqual(approved.drafts(self.items, ["app"], self.root)[0], 3)

    def test_a_draft_of_an_older_version_is_refused(self):
        self.add("newer", "3" * 64, "2026-01-03")
        code, answer = approved.drafts(self.items, ["app"], self.root)
        self.assertEqual((code, answer["drafts"], len(answer["refused"])), (3, [], 1))
        with self.assertRaises(approved.Refused):
            self.approve()

    def test_only_an_approval_that_names_the_file_promotes_it(self):
        for case in ({"body": "승인 대기"}, {"body": "새 시안"}, {"app": "claude"}):
            with self.subTest(case), self.assertRaises(approved.Refused):
                self.approve(**case)
        self.assertEqual(self.states(), ["superseded", "approved", "draft"])
        before = approved.digest(self.old)
        self.approve()
        self.assertEqual(self.states(), ["superseded", "superseded", "approved"])
        self.assertEqual((self.draft["file"], self.draft["replaces"]), ("design/approved/app-logo-3.png", "app/logo@2"))
        self.assertEqual(approved.digest(self.old), before)
        self.assertEqual(approved.problems(self.items, self.root), [])

    def test_a_draft_cannot_hide_among_the_approved_files(self):
        self.draft["file"] = "design/approved/app-logo-2.png"
        self.assertTrue(approved.problems(self.items, self.root))


class Approval(unittest.TestCase):
    """Who approved what, and when, is read from the approval itself."""
    SHA = "a" * 64

    def refused(self, body=None, day="2026-12-27", login="hansom81-art", app="chatgpt-codex-connector", evidence=None, comments=()):
        raw = {"user": {"login": login}, "performed_via_github_app": app and {"slug": app}, "title": "로고",
               "body": f"최종 승인 {self.SHA}" if body is None else body, "created_at": "2026-12-26T16:00:00Z"}  # the 27th in Seoul
        item = {"approved_on": day, "sha256": self.SHA, "value": None, "source": "Drive",
                "evidence": evidence or f"https://github.com/{approved.REPO}/issues/9"}
        try:
            approved.approval(item, lambda path: list(comments) if "comments?" in path else raw)
        except approved.Refused:
            return True
        return False

    def test_the_real_thing_passes(self):
        self.assertFalse(self.refused())
        self.assertFalse(self.refused(app=None))
        self.assertFalse(self.refused(day="2026-12-25", body=f"2026-12-25 승인 {self.SHA}"))

    def test_everything_unclear_is_refused(self):
        for case in ({"login": "someone"}, {"app": "claude"}, {"body": f"새 시안 {self.SHA}"}, {"body": f"미승인 시안 {self.SHA}"},
                     {"body": f"승인 대기 {self.SHA}"}, {"body": "최종 승인"}, {"day": "2026-12-25"}, {"day": "2026-12-28"},
                     {"evidence": "https://example.org/1"}):
            with self.subTest(case):
                self.assertTrue(self.refused(**case))

    def test_a_hash_that_only_claude_wrote_does_not_name_the_file(self):
        note = {"user": {"login": "hansom81-art"}, "body": self.SHA, "performed_via_github_app": {"slug": "claude"}}
        self.assertTrue(self.refused(body="최종 승인", comments=[note]))
        self.assertFalse(self.refused(body="최종 승인", comments=[{**note, "performed_via_github_app": None}]))


if __name__ == "__main__":
    unittest.main()
