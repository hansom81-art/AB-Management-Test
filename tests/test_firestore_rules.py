"""Tries the access rules on Google's Firestore emulator. No account, no key, nothing leaves this machine.

FIRESTORE_EMULATOR_JAR=/path/cloud-firestore-emulator-v1.20.2.jar python3 -m unittest tests.test_firestore_rules
"""
import base64
import datetime
import json
import os
import pathlib
import socket
import subprocess
import tempfile
import time
import unittest
import urllib.error
import urllib.request

RULES = pathlib.Path(__file__).parents[1] / "prototypes/video-knowledge-archive/firebase/firestore.rules"
JAR = os.environ.get("FIRESTORE_EMULATOR_JAR")
DOCS = "projects/demo-archive/databases/(default)/documents"
HASH, NEWER = "a" * 64, "b" * 64
KEY = "yt-SYNTH-demo1"
VIDEO = {"url": "https://www.youtube.com/watch?v=SYNTH-demo1", "added": "2026-12-26", "latest": None}
MADE = {"body": "{}", "observed": True, "review": None}


def token(uid, provider="google.com"):
    """The emulator accepts unsigned tokens; the real service does not."""
    claims = {"sub": uid, "user_id": uid, "aud": "demo-archive", "iss": "https://securetoken.google.com/demo-archive",
              "iat": 0, "exp": 4102444800, "firebase": {"sign_in_provider": provider, "identities": {}}}
    return ".".join(base64.urlsafe_b64encode(json.dumps(p).encode()).decode().rstrip("=")
                    for p in ({"alg": "none", "typ": "JWT"}, claims)) + "."


ME, OTHER, ADMIN = token("owner-test"), token("someone-else"), "owner"  # "owner" skips the rules, to set things up


def value(v):
    if v is None:
        return {"nullValue": None}
    if isinstance(v, dict):
        return {"mapValue": {"fields": {k: value(x) for k, x in v.items()}}}
    return {{bool: "booleanValue", int: "integerValue", str: "stringValue"}[type(v)]: str(v) if type(v) is int else v}


class Published(unittest.TestCase):
    def test_nobody_is_let_in_before_deployment(self):
        self.assertEqual(RULES.read_text().count("== 'OWNER_UID'"), 1)
        self.assertNotIn("if true", RULES.read_text())


@unittest.skipUnless(JAR, "FIRESTORE_EMULATOR_JAR이 없습니다")
class Rules(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            port = s.getsockname()[1]
        cls.base = f"http://127.0.0.1:{port}"
        folder = tempfile.TemporaryDirectory()
        cls.addClassCleanup(folder.cleanup)
        rules = pathlib.Path(folder.name, "firestore.rules")
        rules.write_text(RULES.read_text().replace("OWNER_UID", "owner-test"))
        job = subprocess.Popen(["java", "-jar", JAR, "--host", "127.0.0.1", "--port", str(port), "--rules", str(rules)],
                               cwd=folder.name, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        cls.addClassCleanup(job.wait)
        cls.addClassCleanup(job.terminate)
        for _ in range(120):
            try:
                urllib.request.urlopen(cls.base, timeout=1).close()
                return
            except OSError:
                time.sleep(0.5)
        raise RuntimeError("에뮬레이터가 시작되지 않았습니다")

    def setUp(self):
        self.call("DELETE", f"/emulator/v1/{DOCS}")

    def call(self, method, path, body=None, who=ADMIN):
        request = urllib.request.Request(self.base + path, json.dumps(body).encode() if body is not None else None,
                                         {"Content-Type": "application/json", **({"Authorization": f"Bearer {who}"} if who else {})},
                                         method=method)
        try:
            with urllib.request.urlopen(request, timeout=20) as answer:
                return answer.status, json.loads(answer.read() or "null")
        except urllib.error.HTTPError as error:
            return error.code, error.read().decode()

    def write(self, *docs, who=ME):
        """Several documents at once, all or none. Each is (path, fields) or (path, fields, changed names)."""
        writes = []
        for path, fields, *mask in docs:
            write = {"update": {"name": f"{DOCS}/{path}", "fields": value(fields)["mapValue"]["fields"]}}
            writes.append({**write, **({"updateMask": {"fieldPaths": mask[0]}} if mask else {})})
        return self.call("POST", f"/v1/{DOCS}:commit", {"writes": writes}, who)[0]

    def read(self, path, who=ME):
        return self.call("GET", f"/v1/{DOCS}/{path}", who=who)[0]

    def drop(self, path, who=ME):
        return self.call("DELETE", f"/v1/{DOCS}/{path}", who=who)[0]

    def list(self, limit, who=ME):
        query = {"from": [{"collectionId": "videos"}], **({"limit": limit} if limit else {})}
        return self.call("POST", f"/v1/{DOCS}:runQuery", {"structuredQuery": query}, who)[0]

    def filed(self, **made):
        self.assertEqual(self.write((f"videos/{KEY}", {**VIDEO, "latest": HASH}), (f"videos/{KEY}/analyses/{HASH}", {**MADE, **made}),
                                    who=ADMIN), 200)

    def judge(self, decision="approved", hash=HASH, **change):
        review = {"video": KEY, "analysis": hash, "decision": decision, "reviewer": "사용자", **change}
        return self.write((f"videos/{KEY}/analyses/{hash}", {"review": review}, ["review"]))

    def test_only_the_owner_gets_in(self):
        self.filed()
        for who in (None, OTHER, token("owner-test", "anonymous"), token("owner-test", "password")):
            self.assertEqual({self.read(f"videos/{KEY}", who), self.read(f"videos/{KEY}/analyses/{HASH}", who), self.list(10, who),
                              self.write((f"videos/{KEY}", {**VIDEO, "latest": HASH}), who=who),
                              self.write(("videos/yt-SYNTH-demo2", {**VIDEO, "url": VIDEO["url"][:-1] + "2"}), who=who),
                              self.drop(f"videos/{KEY}", who)}, {403})
        self.assertEqual({self.read(f"videos/{KEY}"), self.read(f"videos/{KEY}/analyses/{HASH}"), self.list(50)}, {200})
        self.assertEqual({self.write(("other/x", {"a": 1})), self.read("other/x")}, {403})

    def test_one_request_cannot_read_everything(self):
        self.assertEqual((self.list(51), self.list(None)), (403, 403))

    def test_the_same_video_has_one_place(self):
        self.assertEqual(self.write((f"videos/{KEY}", VIDEO)), 200)
        for path, change in ((KEY, {"url": "https://www.youtube.com/watch?v=SYNTH-demo2"}), (KEY, {"extra": 1}),
                             ("anything", {}), ("web-" + "a" * 16, {"url": "javascript:alert(1)"}), ("held-" + "a" * 16, {})):
            self.assertEqual(self.write((f"videos/{path}", {**VIDEO, **change})), 403, (path, change))
        self.assertEqual(self.write(("videos/held-" + "a" * 16, {**VIDEO, "url": None})), 200)
        page = "videos/web-" + "a" * 16
        self.assertEqual([self.write((page, {**VIDEO, "url": f"https://example.com/{n}"})) for n in (1, 1, 2)], [200, 200, 403])

    def test_an_analysis_arrives_with_its_video_and_never_changes(self):
        both = ((f"videos/{KEY}", VIDEO), (f"videos/{KEY}/analyses/{HASH}", MADE))
        self.assertEqual(self.write(both[1]), 403)  # no such video
        self.assertEqual(self.write(*both), 200)
        self.assertEqual(self.write((f"videos/{KEY}", {**VIDEO, "latest": NEWER})), 403)  # no such analysis
        self.assertEqual(self.write((f"videos/{KEY}", {**VIDEO, "latest": HASH})), 200)
        self.assertEqual(self.write((f"videos/{KEY}/analyses/{HASH}", {**MADE, "body": "{1}"})), 403)
        self.assertEqual(self.write((f"videos/{KEY}/analyses/{NEWER}", {**MADE, "review": {"decision": "approved"}})), 403)
        self.assertEqual(self.write((f"videos/{KEY}/analyses/{NEWER}", {**MADE, "body": "x" * 900000})), 403)
        self.assertEqual(self.write((f"videos/{KEY}/analyses/short", MADE)), 403)

    def test_reviews_follow_the_same_rules_as_the_program(self):
        self.filed()
        self.assertEqual((self.judge(), self.judge("rejected")), (200, 200))
        review = {"video": KEY, "analysis": HASH, "decision": "approved"}
        self.assertEqual(self.write((f"videos/{KEY}/analyses/{HASH}", {"review": review, "body": "{1}"}, ["review", "body"])), 403)
        self.assertEqual({self.judge("maybe"), self.judge(video="yt-SYNTH-demo2"), self.judge(analysis=NEWER), self.judge(extra=1)}, {403})
        self.write((f"videos/{KEY}/analyses/{NEWER}", MADE), (f"videos/{KEY}", {**VIDEO, "latest": NEWER}))
        self.assertEqual((self.judge(), self.judge(hash=NEWER)), (403, 200))  # the older one is stale

    def test_nothing_unseen_or_without_a_link_is_approved(self):
        self.filed(observed=False)
        self.assertEqual((self.judge(), self.judge("rejected")), (403, 200))
        held = "held-" + "a" * 16
        self.write((f"videos/{held}", {**VIDEO, "url": None, "latest": HASH}), (f"videos/{held}/analyses/{HASH}", MADE), who=ADMIN)
        for decision, status in (("approved", 403), ("rejected", 200)):
            review = {"video": held, "analysis": HASH, "decision": decision}
            self.assertEqual(self.write((f"videos/{held}/analyses/{HASH}", {"review": review}, ["review"])), status)

    def test_daily_requests_only_count_up_to_the_limit(self):
        day = f"calls/{datetime.datetime.now(datetime.timezone.utc):%Y-%m-%d}"
        self.assertEqual({self.write((day, {"used": 2})), self.write(("calls/2020-01-01", {"used": 1}))}, {403})
        for n in range(1, 21):
            self.assertEqual(self.write((day, {"used": n})), 200, n)
        self.assertEqual({self.write((day, {"used": 21})), self.write((day, {"used": 1})), self.drop(day)}, {403})


if __name__ == "__main__":
    unittest.main()
