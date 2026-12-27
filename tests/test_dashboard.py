import json
import pathlib
import re
import struct
import subprocess
import sys
import unittest

ROOT = pathlib.Path(__file__).parents[1]
APP = ROOT / "docs" / "dashboard"
sys.path[:0] = [str(ROOT / "scripts" / "agent-run"), str(ROOT / "scripts")]
import agent_run as ar  # noqa: E402
import dashboard_version  # noqa: E402
import work  # noqa: E402


def node(code, data):
    done = subprocess.run(["node", "--input-type=module", "-e", code, "--", json.dumps(data)],
                          cwd=ROOT, capture_output=True, text=True, timeout=60)
    if done.returncode:
        raise AssertionError(done.stderr)
    return json.loads(done.stdout)


class Dashboard(unittest.TestCase):
    def test_javascript(self):
        done = subprocess.run(["node", "--test", "tests/dashboard.test.mjs"], cwd=ROOT,
                              capture_output=True, text=True, timeout=120)
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)

    def test_browser(self):
        if subprocess.run(["node", "-e", "require('playwright')"], cwd=ROOT, capture_output=True).returncode:
            self.skipTest("Playwright가 없습니다")
        done = subprocess.run(["node", "tests/dashboard.browser.cjs"], cwd=ROOT,
                              capture_output=True, text=True, timeout=240)
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)

    def test_version_follows_the_contents(self):
        versions = dashboard_version.current()
        self.assertEqual({v.split("-")[1] for v in versions}, {dashboard_version.digest()},
                         "python3 scripts/dashboard_version.py 를 실행하세요")
        self.assertEqual(len(versions), 1)

    def test_colors_meet_wcag_aa(self):
        css = (APP / "style.css").read_text()
        # Light is the default (#116); dark is what the user may pick, never what the phone picks.
        themes = [dict(re.findall(r"--(\w+): (#[0-9a-f]{3,6})", block)) for block in
                  (css.split(":root {")[1].split("}")[0], css.split(':root[data-theme="dark"] {')[1].split("}")[0])]
        self.assertEqual([t["bg"] for t in themes], ["#f5f5f7", "#000000"])
        self.assertEqual(themes[0].keys(), themes[1].keys())

        def light(value):
            value = value[1:] if len(value) == 7 else "".join(c * 2 for c in value[1:])
            parts = [int(value[i:i + 2], 16) / 255 for i in (0, 2, 4)]
            parts = [c / 12.92 if c <= .04045 else ((c + .055) / 1.055) ** 2.4 for c in parts]
            return .2126 * parts[0] + .7152 * parts[1] + .0722 * parts[2] + .05

        def contrast(a, b):
            return max(light(a), light(b)) / min(light(a), light(b))
        for color in themes:
            for back in ("bg", "card"):  # "card" on "go" is also the filled button
                for name in ("text", "soft", "go", "ok", "ask", "bad", "off"):
                    self.assertGreaterEqual(contrast(color[name], color[back]), 4.5, (name, color[back]))
                for name in ("edge", "warm"):  # outlines and the icon of "조치 필요"
                    self.assertGreaterEqual(contrast(color[name], color[back]), 3, (name, color[back]))
        # The state colours (#199): exact marks on both screens, and readable words beside them.
        marks = dict(re.findall(r"--(m-\w+): (#\w{6})", css))
        self.assertEqual(marks, {"m-done": "#34c759", "m-run": "#0a84ff", "m-act": "#ff3b30", "m-check": "#ffd60a", "m-wait": "#8e8e93"})
        for mark in marks.values():  # the number of a piece of work on its whole colour (#210)
            self.assertGreaterEqual(contrast("#000000", mark), 4.5, mark)
        for color, words in zip(themes, re.findall(r"--act: (#\w{6}); --check: (#\w{6})", css), strict=True):
            for word in words:
                self.assertGreaterEqual(min(contrast(word, color["bg"]), contrast(word, color["card"])), 4.5, word)
        self.assertNotIn("prefers-color-scheme", css)
        self.assertNotIn("opacity", css)  # fading old data would undo the contrast above

    def test_reads_what_agent_run_writes(self):
        out = []
        for number, state in enumerate(ar.NEXT, 1):
            at = "2026-12-25T00:00:00Z"
            out.append({"id": number, "user": {"login": "hansom81-art"},
                        "issue_url": "https://api.github.com/repos/x/y/issues/7",
                        "body": ar.render({"task_id": "AB-7", "issue": 7, "state": state,
                                           "created_at": at, "heartbeat_at": at, "attempt": 1,
                                           "run_id": "session_abcdefgh", "reason": "a --> b",
                                           "history": [{"at": at, "event": state}]})})
        read = node("import {readComment} from './docs/dashboard/model.js';"
                    "console.log(JSON.stringify(JSON.parse(process.argv.at(-1)).map(readComment)))", out)
        self.assertEqual([r["state"] for r in read], list(ar.NEXT))
        self.assertEqual({r["reason"] for r in read}, {"a --> b"})

    def test_the_same_places_as_agent_run(self):
        links = ["https://github.com/hansom81-art/AB-Management-Test/pull/1", "https://claude.ai/code/routines", "https://chatgpt.com/",
                 "https://hansom81-art.github.io/AB-Management-Test/workspace/alert/#update", "https://script.google.com/home",
                 "https://github.com/other/repo", "http://claude.ai/", "https://claude.ai.evil.example/", "https://chatgpt.com/a b", ""]
        read = node("import {placeLink} from './docs/dashboard/model.js';"
                    "console.log(JSON.stringify(JSON.parse(process.argv.at(-1)).map(l => Boolean(placeLink(l)))))", links)
        self.assertEqual(read, [bool(ar.PLACES.fullmatch(link)) for link in links])
        self.assertEqual(read, [True] * 5 + [False] * 5)

    def test_links_issues_like_work_py(self):
        bodies = ["후속: #3\n요청: 가\n구분: 시험", "업무: W-2", "#4의 후속 지시", "후속: 없음",
                  "내용만", "후속 : #5\r\n구분: 개발", None]
        raws = [{"number": 9, "title": "t", "body": b, "state": "open",
                 "created_at": "2026-12-25T00:00:00Z"} for b in bodies]
        read = node("import {readIssue} from './docs/dashboard/model.js';"
                    "console.log(JSON.stringify(JSON.parse(process.argv.at(-1)).map(readIssue)))", raws)
        self.assertEqual([(r["parent"], r["scope"]) for r in read],
                         [(i["parent"], i["scope"]) for i in map(work.read_issue, raws)])

    def test_stores_only_the_chosen_theme(self):
        code = (APP / "theme.js").read_text()
        self.assertEqual(re.findall(r"localStorage\.\w+\([^)]*\)", code),
                         ["localStorage.getItem(THEME)", "localStorage.setItem(THEME, name)"])

    def test_installable_from_a_subfolder(self):
        manifest = json.loads((APP / "manifest.webmanifest").read_text())
        # The name the user chose in #56. PR #57 was merged without it.
        self.assertEqual((manifest["name"], manifest["short_name"]), ("NEXUS (넥서스)", "NEXUS"))
        self.assertEqual((manifest["start_url"], manifest["scope"], manifest["display"]),
                         ("./", "./", "standalone"))
        self.assertNotIn("orientation", manifest)  # must follow folding and unfolding
        kinds = set()
        for icon in manifest["icons"]:
            data = (APP / icon["src"]).read_bytes()
            width, height = struct.unpack(">II", data[16:24])
            self.assertEqual(f"{width}x{height}", icon["sizes"])
            kinds.add((icon["sizes"], icon["purpose"]))
        self.assertEqual(kinds, {(s, p) for s in ("192x192", "512x512") for p in ("any", "maskable")})
        # A home screen shortcut that ignores the manifest must not enlarge the 48px browser tab icon (#145).
        touch = re.search(r'<link rel="apple-touch-icon" href="([^"]+)">', (APP / "index.html").read_text())[1]
        self.assertIn(touch, [i["src"] for i in manifest["icons"] if i["sizes"] == "192x192"])
        page = (APP / "index.html").read_text()
        self.assertIn("<h1>NEXUS</h1>", page)
        self.assertFalse(re.findall(r'(?:src|href)="(?:/|http)', page))
        for name in re.findall(r'"([\w./-]+\.\w+)"', (APP / "sw.js").read_text()):
            self.assertTrue((APP / name).is_file() or name == "sw.js", name)

    def test_no_token_and_no_html_injection(self):
        for path in APP.glob("*.js"):
            code = path.read_text()
            self.assertNotRegex(code, r"innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(")
            self.assertNotRegex(code, r"(?i)authorization|bearer|gh[pousr]_|github_pat_|sessionStorage")
            # theme.js keeps the color choice, share.js the public records that Feed.pack() lets through (#127), studio.js the numbers of an edit (#250).
            if path.name not in ("theme.js", "share.js", "studio.js"):
                self.assertNotIn("localStorage", code)


if __name__ == "__main__":
    unittest.main()
