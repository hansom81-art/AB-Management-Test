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
NEW = "ea3e977c60baa6e0625dc644ed25893a9aea15a208f4d722b78e90e81766c20a"


class Registered(unittest.TestCase):
    def setUp(self):
        self.items = approved.load()

    def test_the_list_is_sound(self):
        self.assertEqual(approved.problems(self.items), [])

    def test_any_way_of_asking_leads_to_the_latest_logo_and_sets_the_old_one_apart(self):
        for words in (["AB WORKSPACE", "로고"], ["ab", "workspace", "logo"], ["평행사변형"], ["ab", "삼각형"]):
            with self.subTest(words):
                answer = approved.find(self.items, words)
                self.assertEqual([i["sha256"] for i in answer["current"]], [NEW])
                self.assertIn(OLD, [i["sha256"] for i in answer["do_not_use"]])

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
            self.assertIn(command, ("find", "verify", "add", "got", "check"))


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


if __name__ == "__main__":
    unittest.main()
