"""The look shared by every app (#148): same values as NEXUS, same file everywhere, readable accents."""
import re
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import app_design  # noqa: E402

BASE = app_design.BASE.read_text(encoding="utf-8")
DARK = "@media (prefers-color-scheme: dark) {"


def values(block):
    return dict(re.findall(r"--([\w-]+): ([^;]+);", block))


def themes(css):
    """Light and dark values set by a file, taken from its first :root blocks."""
    light = values(css.split(":root {", 1)[1].split("}")[0]) if ":root {" in css else {}
    dark = values(css.split(DARK, 1)[1].split("}")[0]) if DARK in css else {}
    return light, dark


def contrast(a, b):
    def light(value):
        parts = [int(value[i:i + 2], 16) / 255 for i in (1, 3, 5)]
        parts = [c / 12.92 if c <= .04045 else ((c + .055) / 1.055) ** 2.4 for c in parts]
        return .2126 * parts[0] + .7152 * parts[1] + .0722 * parts[2] + .05
    return max(light(a), light(b)) / min(light(a), light(b))


class AppDesign(unittest.TestCase):
    def test_values_are_those_of_nexus(self):
        nexus = (ROOT / "docs/dashboard/style.css").read_text(encoding="utf-8")
        light, dark = themes(BASE)
        self.assertEqual(light, values(nexus.split(":root {", 1)[1].split("}")[0]))
        self.assertEqual(dark, values(nexus.split(':root[data-theme="dark"] {', 1)[1].split("}")[0]))

    def test_every_app_has_the_same_file_and_loads_it_first(self):
        copies = app_design.copies()
        self.assertIn(ROOT / "docs/archive/base.css", copies)
        for copy in copies:
            with self.subTest(copy.parent):
                self.assertEqual(copy.read_text(encoding="utf-8"), BASE, "python3 scripts/app_design.py 를 실행하세요")
                page = (copy.parent / "index.html").read_text(encoding="utf-8")
                self.assertRegex(page, r'(?s)href="base\.css".*href="style\.css"')
                worker = copy.parent / "sw.js"
                if worker.exists():
                    self.assertIn('"base.css"', worker.read_text(encoding="utf-8"))
                self.assertIn(f'content="{themes(BASE)[0]["bg"]}"', page)

    def test_apps_choose_only_a_readable_accent(self):
        for copy in app_design.copies():
            css = (copy.parent / "style.css").read_text(encoding="utf-8")
            own = themes(css)
            with self.subTest(copy.parent):
                for mine, shared in zip(own, themes(BASE)):
                    self.assertLessEqual(mine.keys(), {"go"})
                    accent = mine.get("go", shared["go"])
                    for back in ("bg", "card"):  # "card" on the accent is also the filled button
                        self.assertGreaterEqual(contrast(accent, shared[back]), 4.5, (accent, back))
                self.assertEqual(len(re.findall(r"#[0-9a-fA-F]{3,8}\b", css)), sum(map(len, own)), "색은 토큰으로 쓰세요")

    def test_every_ai_is_led_to_the_rules(self):
        skill = (ROOT / ".claude/skills/app-design/SKILL.md").read_text(encoding="utf-8")
        self.assertRegex(skill, r"\A---\nname: app-design\ndescription: .+\n---\n")
        self.assertIn("docs/app-design.md", skill)
        self.assertIn("(app-design.md)", (ROOT / "docs/collaboration.md").read_text(encoding="utf-8"))


if __name__ == "__main__":
    unittest.main()
