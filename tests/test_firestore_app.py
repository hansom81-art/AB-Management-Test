"""The video archive's screen on Firestore (#320): the same answers as the program, then a real browser on Google's emulators.

FIREBASE_TOOLS=/path/node_modules python3 -m unittest tests.test_firestore_app
"""
import copy
import json
import os
import pathlib
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

ROOT = pathlib.Path(__file__).parents[1]
APP = ROOT / "prototypes" / "video-knowledge-archive"
sys.path.insert(0, str(APP))
import archive  # noqa: E402

TOOLS = os.environ.get("FIREBASE_TOOLS")
LINKS = ["https://youtu.be/SYNTH-demo1?si=abc&t=30", "http://www.youtube.com/watch?t=5&v=SYNTH-demo1&list=PL1", "https://m.youtube.com/shorts/SYNTH-demo1",
         " https://music.youtube.com/watch?v=SYNTH-demo1#top ", "https://Example.com:443/v?b=2&a=1&utm_source=x#t=3", "https://example.com/v?a=1&b=2",
         "https://example.com/영상/가?제목=나 다".replace(" ", "+"), "https://example.com:8443/a*b~c?q=a*b~c%20d&e=", "HTTP://EXAMPLE.com", "https://영상.example/x",
         "javascript:alert(1)", "file:///etc/passwd", "https://a:b@example.com/", "https://youtu.be/short", "example.com",
         "https://www.youtube.com/@channel", "https://example.com:x/", "https://exa mple.com/", "", None, 5]


class Model(unittest.TestCase):
    """Runs everywhere: needs only Node."""

    def cases(self, folder):
        bodies = [json.loads(p.read_text(encoding="utf-8")) for d in ("synthetic", "public-test") for p in sorted((APP / d).glob("*.json"))
                  if ".review" not in p.name]
        for body in bodies[:3]:  # The made-up examples are kept without what the program adds to them.
            body.update({k: v for k, v in {"schema": "video-analysis/1", "synthetic": True, "provider": "mock", "model": "none", "prompt": "p/1",
                                           "analyzed_at": "2026-12-29T00:00:00+00:00"}.items() if k not in body})
            for name in set(body) - set(archive.SCHEMA["$defs"]["analysis"]["properties"]):
                del body[name]
        times = iter(f"2026-12-29T00:{n // 60:02}:{n % 60:02}+00:00" for n in range(3000))
        with mock.patch.object(archive, "now", lambda: next(times)):
            store = archive.Archive(pathlib.Path(folder) / "a.db")
            ids = [store.take(b)["id"] for b in bodies]
            store.edit(ids[0], {"title": "내 제목", "interest": 3, "note": "메모 AI", "tags": ["나무", "AI"]})
            store.edit(ids[1], {"interest": 1, "category": "기술"})
            store.decide(ids[0], "approved")
            newer = copy.deepcopy(bodies[0])
            newer["parts"][0]["content"].update(title="새 제목 \"따옴표\" \\ \n 줄", summary="새 요약 \u0001 😀", basis={"frames": False, "audio": False})
            store.take(newer)  # Newer and not reviewed, while the approved one stays on screen.
            store.decide(ids[1], "rejected")
            gap = copy.deepcopy(bodies[1])
            part = gap["parts"][0]
            gap.update(url="https://example.com/v?b=2&a=1", duration=900, parts=[{**copy.deepcopy(part), "start": 300, "end": 400}, {**copy.deepcopy(part), "start": 0, "end": 200}])
            store.take(gap)
            store.take({**newer, "url": None})
            store.add("https://www.youtube.com/shorts/SYNTH-kept1", 61)
            store.edit(store.add("https://www.youtube.com/watch?v=SYNTH-kept2")["id"], {"title": "하루 영어 회화"})
            store.learn(store.add("https://www.youtube.com/watch?v=SYNTH-kept3")["id"], "산책 daily", "가상 채널")
            answer = store.packet(ids[2])["answer"]
            answer.update(decision="approved", plain="쉬운 말", use="쓰는 법")
            if answer["claims"]:
                answer["claims"][0].update(check="disputed", source="https://example.org/study")
            store.load(answer)
        records = []
        with store.db() as db:
            for row in db.execute("SELECT * FROM videos ORDER BY added DESC, rowid DESC"):
                records.append({"row": {"id": row["id"], "url": row["url"], "added": row["added"], "duration": row["duration"], "edit": json.loads(row["edit"]),
                                        "about": {k: row[k] for k in ("title", "channel", "tall") if row[k]}}, "want": store.view(db, row),
                                "versions": [{"body": json.loads(r["body"]), "review": json.loads(r["review"]) if r["review"] else None}
                                             for r in db.execute("SELECT * FROM analyses WHERE video = ? ORDER BY n", (row["id"],))]})
        finds = []
        for asked in ({}, {"q": "산책"}, {"q": "새 요약"}, {"q": "쉬운 말"}, {"q": "ＡＩ 메모"}, {"q": "없는낱말"}, {"state": "approved"}, {"state": "held"},
                      {"category": "업무·IT"}, {"tag": "나무"}, {"q": "영어", "state": "waiting"}):
            got = store.find(asked.get("q", ""), asked.get("category", ""), asked.get("tag", ""), asked.get("state", ""))
            finds.append([asked, {"ids": [v["id"] for v in got.pop("videos")], **got}])

        def tried(work, *args):
            try:
                return work(*args)
            except archive.Bad as bad:
                return bad

        def refusal(name, body):
            got = tried(archive.read_analysis, body) if name == "analysis" else tried(archive.check, body, name)
            return [got.code, got.where] if isinstance(got, archive.Bad) else None

        def broken(change):
            body = copy.deepcopy(bodies[0])
            change(body)
            return body
        content = lambda b: b["parts"][0]["content"]  # noqa: E731
        checks = [("analysis", b) for b in (*bodies, newer, gap, None, [], broken(lambda b: b.pop("url")), broken(lambda b: b.update(extra=1)),
                                            broken(lambda b: b.update(duration="5")), broken(lambda b: b.update(duration=True)), broken(lambda b: b["parts"].clear()),
                                            broken(lambda b: b["parts"][0].update(end=0)), broken(lambda b: b["parts"][0].update(start=9, end=9)),
                                            broken(lambda b: content(b).update(title=" ")), broken(lambda b: content(b).update(title="😀" * 200)),
                                            broken(lambda b: content(b).update(title="😀" * 201)), broken(lambda b: content(b)["moments"].append({"at": "1:2", "text": "x"})),
                                            broken(lambda b: content(b)["tags"].append(3)))]
        checks += [("edit", e) for e in ({"title": None, "interest": 3}, {"interest": 4}, {"interest": True}, {"id": "x"}, {"__proto__x": 1}, {"category": ""})]
        return {"links": [[u, "url" if isinstance(tried(archive.identify, u), archive.Bad) else list(archive.identify(u))] for u in LINKS],
                "prints": [[b, archive.fingerprint(b)] for b in (*bodies, newer, gap)], "records": records, "finds": finds,
                "checks": [[name, body, refusal(name, body)] for name, body in checks]}

    def test_the_same_answers_as_the_program(self):
        with tempfile.TemporaryDirectory() as folder:
            path = pathlib.Path(folder) / "cases.json"
            path.write_text(json.dumps(self.cases(folder), ensure_ascii=False), encoding="utf-8")
            done = subprocess.run(["node", "--test", "tests/firestore_model.test.mjs"], cwd=ROOT, capture_output=True, text=True, timeout=60,
                                  env={**os.environ, "CASES": str(path)})
        self.assertEqual(done.returncode, 0, done.stdout[-6000:] + done.stderr)

    def test_the_ordinary_app_does_not_know_about_it(self):
        for folder in (APP / "web", ROOT / "docs" / "archive"):
            for path in folder.glob("*.*"):
                self.assertNotRegex(path.read_text(encoding="utf-8").lower(), "firebase|firestore", path)


@unittest.skipUnless(TOOLS, "FIREBASE_TOOLS가 없습니다")
class Browser(unittest.TestCase):
    def test_login_store_search_review_and_delete(self):
        done = subprocess.run(["node", "tests/firestore_app.browser.cjs"], cwd=ROOT, capture_output=True, text=True, timeout=180)
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)


if __name__ == "__main__":
    unittest.main()
