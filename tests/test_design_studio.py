"""DESIGN STUDIO (#250): what the user approves on the phone is what a session registers and puts into the app, or nothing."""
import json
import pathlib
import re
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]
APP = ROOT / "docs" / "dashboard"
sys.path.insert(0, str(ROOT / "scripts"))
import approved  # noqa: E402
import design_studio as studio  # noqa: E402

RECIPE = {"wordmark": {"dy": 6}}


def editable(items):
    """The list as it was when the newest original whose parts are registered was current. A newer logo may have none yet (#244)."""
    book, out = json.loads((ROOT / "design" / "regions.json").read_text(encoding="utf-8")), []
    for item in items:
        newest = max((i["version"] for i in items if i["id"] in book and (i["project"], i["asset"]) == (item["project"], item["asset"])), default=None)
        if newest is None or item["state"] == "draft" and item["version"] > newest and item["parent"] in book:
            out.append(item)
        elif item["version"] <= newest:
            out.append({**item, "state": "approved"} if item["version"] == newest else item)
    return out


def written(body, login="hansom81-art", app=None):
    issue = {"user": {"login": login}, "title": "[DESIGN STUDIO] nexus/logo", "body": body, "created_at": "2026-12-27T16:00:00Z",
             "performed_via_github_app": app}
    return lambda path: issue


class Screen(unittest.TestCase):
    def test_rules_and_pixels(self):
        done = subprocess.run(["node", "--test", "tests/studio.test.mjs"], cwd=ROOT, capture_output=True, text=True, timeout=120)
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)

    def test_every_file_is_there_without_a_connection(self):
        listed = re.findall(r'"([\w./-]+\.\w+)"', (APP / "sw.js").read_text())
        self.assertLessEqual({p.name for p in APP.glob("studio*")}, set(listed))
        page = (APP / "studio.html").read_text()
        self.assertFalse(re.findall(r'(?:src|href)="(?:/|http)', page))
        self.assertIn("connect-src https://raw.githubusercontent.com;", page)  # it can read the public originals and send nothing

    def test_every_editable_original_is_registered_exactly(self):
        items = {i["id"]: i for i in approved.load()}
        for name, entry in json.loads((ROOT / "design" / "regions.json").read_text(encoding="utf-8")).items():
            self.assertEqual(items[name]["sha256"], entry["sha256"])

    def test_browser_and_the_approval_it_writes(self):
        if subprocess.run(["node", "-e", "require('playwright')"], cwd=ROOT, capture_output=True).returncode:
            self.skipTest("Playwright가 없습니다")
        done = subprocess.run(["node", "tests/studio.browser.cjs"], cwd=ROOT, capture_output=True, text=True, timeout=240)
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)
        asked = json.loads(done.stdout)
        self.assertEqual(studio.order(asked["body"])["sha256"], asked["sha"])
        # The browser and Node make the same bytes, and the words count as an approval of exactly this file.
        with tempfile.TemporaryDirectory() as folder:
            wish = studio.order(asked["body"])
            made = studio.make(editable(approved.load()), wish["parent"], wish["recipe"], pathlib.Path(folder) / "x.png")[1]
            marked = studio.order(asked["marked"])  # a part marked by finger comes with its outline
            again = studio.make(editable(approved.load()), marked["parent"], marked["recipe"], pathlib.Path(folder) / "y.png", areas=marked["areas"])[1]
        self.assertEqual((again["sha256"], again["outside"]), (marked["sha256"], 0))
        self.assertEqual((made["sha256"], made["outside"]), (asked["sha"], 0))
        day = re.search(r"승인 날짜: (\S+)", asked["body"])[1]
        item = {"sha256": asked["sha"], "value": None, "source": "", "approved_on": day, "evidence": f"https://github.com/{approved.REPO}/issues/999"}
        self.assertTrue(approved.approval(item, lambda path: {**written(asked["body"])(path), "created_at": f"{day}T01:00:00Z"}, named=True))


class Take(unittest.TestCase):
    """In a copy of the files, so that nothing real is approved."""
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = pathlib.Path(folder.name)
        for name in ("design", "docs/dashboard", "scripts"):
            shutil.copytree(ROOT / name, self.root / name, ignore=shutil.ignore_patterns("__pycache__"))
        self.items = editable(approved.load(self.root / "design" / "approved.json"))
        approved.save(self.items, self.root, self.root / "design" / "approved.json")
        self.now = next(i for i in self.items if i["state"] == "approved" and i["id"].startswith("nexus/logo@"))
        made = studio.make(self.items, self.now["id"], RECIPE, self.root / "x.png", self.root)[1]
        self.wish = {"v": 1, "parent": self.now["id"], "parent_sha256": self.now["sha256"], "recipe": RECIPE, "sha256": made["sha256"]}

    def body(self, **other):
        wish = {**self.wish, **other}
        return f"이 결과를 최종 승인했다. SHA-256: {wish['sha256']}\r\n\r\n```json\r\n{json.dumps(wish)}\r\n```\r\n"

    def test_what_was_approved_becomes_the_current_version(self):
        item, made = studio.take(self.items, 999, self.root, written(self.body()))
        self.assertEqual((item["state"], item["sha256"], item["approved_on"]), ("approved", self.wish["sha256"], "2026-12-28"))  # Seoul
        self.assertEqual((item["replaces"], item["edit"], self.now["state"]), (self.now["id"], {"recipe": RECIPE}, "superseded"))
        self.assertEqual(approved.problems(self.items, self.root), [])
        self.assertTrue((self.root / self.now["file"]).is_file(), "the version before stays")
        self.assertEqual(made["entry"]["sha256"], item["sha256"])
        command = studio.icons(item, made, self.root)[0]
        self.assertIn("--small", command)
        self.assertRegex(command[command.index("--name") + 1], r"^nexus-\d+$")

    def test_anything_that_differs_changes_nothing(self):
        before = json.dumps(approved.load(self.root / "design" / "approved.json"))
        files = sorted(p.name for p in (self.root / "design").rglob("*"))
        good = self.body()
        for name, read, why in (
                ("another result", written(self.body(sha256="0" * 64)), "다릅니다"),
                ("another original", written(self.body(parent_sha256="0" * 64)), "다릅니다"),
                ("old original", written(self.body(parent="nexus/logo@1")), "현재 승인본이 아닙니다"),
                ("unknown part", written(self.body(recipe={"wing": {"dx": 1}})), "없습니다"),
                ("a stranger", written(good, login="someone"), "사용자나 GPT"),
                ("Claude itself", written(good, app={"slug": "claude"}), "사용자나 GPT"),
                ("no approval", written(good.replace("승인했다", "만들었다")), "승인했다는 말"),
                ("two orders", written(good + good), "여러 개"),
                ("no order", written("승인"), "기록이 없거나")):
            with self.subTest(name), self.assertRaisesRegex(approved.Refused, why):
                studio.take(json.loads(before), 999, self.root, read)
            self.assertEqual(sorted(p.name for p in (self.root / "design").rglob("*")), files, name)

    def test_the_icons_are_made_from_it(self):
        try:
            import PIL  # noqa: F401
        except ImportError:
            self.skipTest("Pillow가 없습니다")
        # A colour alone leaves the symbol and the letters as close as they are in the original.
        recipe = {"crystal": {"color": "blue"}}
        sha = studio.make(self.items, self.now["id"], recipe, self.root / "y.png", self.root)[1]["sha256"]
        item, made = studio.take(self.items, 999, self.root, written(self.body(recipe=recipe, sha256=sha)))
        approved.save(self.items, self.root, self.root / "design" / "approved.json")
        studio.register(made["entry"], item["id"], self.root / "design" / "regions.json")
        studio.replace_icons(studio.icons(item, made, self.root))
        app = self.root / "docs" / "dashboard"
        for page in ("index.html", "studio.html", "sw.js", "manifest.webmanifest"):
            for icon in re.findall(r"icons/[\w.-]+\.png", (app / page).read_text()):
                self.assertTrue((app / icon).is_file(), f"{page}: {icon}")

    def test_a_logo_that_came_as_webp_reaches_its_app_too(self):
        """AB WORKSPACE and BCH (#282): approved on the screen with a part marked by finger, taken, cut and put into the app."""
        try:
            from PIL import Image
        except ImportError:
            self.skipTest("Pillow가 없습니다")
        for name in ("docs/workspace", "docs/archive", "docs/install", "prototypes/video-knowledge-archive/web"):
            shutil.copytree(ROOT / name, self.root / name)
        marks = {"area1": {"label": "영역 1", "line": "700.300.760.300.760.360.700.360"}}
        for name, app in (("ab-workspace/logo@3", "workspace"), ("bch/logo@1", "archive")):
            with self.subTest(name):
                item = next(i for i in self.items if i["id"] == name)
                entry = json.loads((self.root / "design" / "regions.json").read_text(encoding="utf-8"))[name]
                with Image.open(self.root / item["file"]) as original, Image.open(self.root / entry["pixels"]["file"]) as copy:
                    self.assertEqual(original.convert("RGB").tobytes(), copy.tobytes(), "the copy has the pixels of the original")
                recipe = {"letters": {"color": "purple"}, "area1": {"light": -10}}
                sha = studio.make(self.items, name, recipe, self.root / f"{app}.png", self.root, marks)[1]["sha256"]
                wish = {"v": 1, "parent": name, "parent_sha256": item["sha256"], "recipe": recipe, "sha256": sha, "areas": marks}
                text = f"이 결과를 최종 승인했다. SHA-256: {sha}\n\n```json\n{json.dumps(wish)}\n```\n"
                new, made = studio.take(self.items, 999, self.root, written(text))
                approved.save(self.items, self.root, self.root / "design" / "approved.json")
                self.assertEqual((new["state"], new["edit"]["areas"], made["outside"]), ("approved", marks, 0))
                self.assertEqual(approved.problems(self.items, self.root), [])
                studio.register(made["entry"], new["id"], self.root / "design" / "regions.json")
                studio.replace_icons(studio.icons(new, made, self.root))
                for page in ("index.html", "manifest.webmanifest"):
                    for icon in re.findall(r"icons/[\w.-]+\.png", (self.root / "docs" / app / page).read_text()):
                        self.assertTrue((self.root / "docs" / app / icon).is_file(), icon)
                studio.make(self.items, new["id"], {"letters": {"light": 20}}, self.root / f"{app}-next.png", self.root)  # and it can be edited again


if __name__ == "__main__":
    unittest.main()
