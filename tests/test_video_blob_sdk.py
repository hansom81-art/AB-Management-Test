"""cloud.py on Vercel's own JavaScript SDK, against a Blob service on this computer (#385). Made-up tokens and records.

Real here: @vercel/blob 3.0.1, and the emulator's ETags and answers. Made up: everything private, the cache, the failures
(see video_blob_world.mjs). Needs Node 22 and, to fetch those two packages, the npm registry; without them it is skipped.
"""
import base64
import collections.abc
import http.client
import json
import os
import pathlib
import re
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT = pathlib.Path(__file__).parents[1]
sys.path.insert(0, str(ROOT / "tests"))
import test_video_cloud as fake  # noqa: E402  As a module, or its own tests would run here a second time.
from video_cloud_host import APP, Blob, cloud  # noqa: E402
from sdk_blob import SdkBlob  # noqa: E402

SECRET = "syntheticsecret"
FILES = [*(APP / "vercel" / "sdk").glob("*.*"), *(ROOT / "tests").glob("video_blob_*.mjs")]


def setUpModule():
    global FOLDER, BASE
    folder = tempfile.TemporaryDirectory()
    unittest.addModuleCleanup(folder.cleanup)
    FOLDER = pathlib.Path(folder.name)
    for file in FILES:
        shutil.copy(file, FOLDER)
    try:
        version = subprocess.run(["node", "--version"], capture_output=True, text=True).stdout
        if int(re.match(r"v(\d+)", version)[1]) < 22:
            raise unittest.SkipTest("Node 22가 필요합니다")
        # Exactly the versions and hashes of package-lock.json, and none of their install scripts.
        done = subprocess.run(["npm", "ci", "--ignore-scripts", "--no-audit", "--no-fund"], cwd=FOLDER, capture_output=True, text=True, timeout=120)
    except (OSError, TypeError, subprocess.TimeoutExpired):
        raise unittest.SkipTest("Node나 npm을 쓸 수 없습니다") from None
    if done.returncode:
        raise unittest.SkipTest("공식 SDK를 내려받지 못했습니다: " + done.stderr[-300:])
    world = subprocess.Popen(["node", "video_blob_world.mjs"], cwd=FOLDER, env={"PATH": os.environ["PATH"]}, stdout=subprocess.PIPE, text=True)
    unittest.addModuleCleanup(world.stdout.close)
    unittest.addModuleCleanup(world.wait)
    unittest.addModuleCleanup(world.kill)
    BASE = world.stdout.readline().strip()
    if not BASE:
        raise RuntimeError("the Blob service did not start")


def world(path, **body):
    line = http.client.HTTPConnection(BASE.removeprefix("http://"), timeout=20)
    try:
        line.request("POST", "/test/" + path, json.dumps(body))
        return json.loads(line.getresponse().read())
    finally:
        line.close()


class Kept(collections.abc.MutableMapping):
    """What the service holds, looked at from behind. The same content is the same object, as the tests of #383 expect."""
    def __init__(self, store):
        self.store, self.seen = store, {}

    def all(self):
        return {name: self.seen.setdefault((name, raw, etag), (base64.b64decode(raw), etag)) for name, raw, etag in world("blobs", store=self.store)}

    def __getitem__(self, name):
        return self.all()[name]

    def __iter__(self):
        return iter(self.all())

    def __len__(self):
        return len(self.all())

    def __setitem__(self, name, value):
        raw, etag = base64.b64encode(value[0]).decode(), value[1] if value[1].startswith('"') else f'"{value[1]}"'
        self.seen[name, raw, etag] = value
        world("set", store=self.store, name=name, raw=raw, etag=etag)

    def __delitem__(self, name):
        world("set", store=self.store, name=name, raw=None)


class Real(Blob):
    """The stand-in of #383 with its memory replaced by the SDK. before, lose and fail happen in the service itself."""
    stores = 0

    def __init__(self, **more):
        super().__init__()
        Real.stores += 1
        self.store = f"synthetic{Real.stores}"
        self.kept = Kept(self.store)
        self.token = f"vercel_blob_rw_{self.store}_{SECRET}"
        guard = ("node", "--import", str(FOLDER / "video_blob_guard.mjs"))
        self.sdk = SdkBlob(FOLDER / "blob.mjs", more.pop("address", BASE + "/api/blob"), more.pop("token", self.token), guard, **more)

    def under(self, fault, work, *args):
        if not fault:
            return work(*args)
        world("fault", fault=fault)
        try:
            return work(*args)
        finally:
            world("fault", fault=None)

    def failing(self):
        return self.fail and ("closed" if isinstance(self.fail, cloud.Blocked) else "cut")

    def get(self, name):
        self.log.append(("get", name))
        return self.under(self.failing(), self.sdk.get, name)

    def put(self, name, raw, etag):
        self.log.append(("put", name))
        if self.before:
            other, self.before = self.before, None
            other()
        lose, self.lose = self.lose, None
        return self.under(self.failing() or lose and "lost", self.sdk.put, name, raw, etag)

    def asked(self):
        return [r for r in world("log") if self.token in r["headers"].get("authorization", "")]

    def puts(self):
        """Counted by the service: a second try the SDK made on its own would show here."""
        return [r["path"] for r in self.asked() if r["method"] == "PUT"]


class OnSdk:
    def setUp(self):
        self.addCleanup(setattr, fake, "Blob", fake.Blob)
        fake.Blob = Real
        super().setUp()


class Doors(OnSdk, fake.Doors):
    pass


class Records(OnSdk, fake.Records):
    pass


class Rounds(OnSdk, fake.Rounds):
    pass


class Keeping(OnSdk, fake.Keeping):
    pass


class Limits(OnSdk, fake.Limits):
    pass


class Contract(unittest.TestCase):
    """The adapter alone."""
    def setUp(self):
        self.blob = Real()
        self.etag = self.blob.put("state", b"one", None)

    def fails(self, fault, work, *args, kind=OSError):
        with self.assertRaises(kind) as caught:
            self.blob.under(fault, work, *args)
        self.assertNotIn(SECRET, repr(caught.exception) + repr(caught.exception.__context__))
        return str(caught.exception)

    def test_what_is_read_can_be_written_back_once(self):
        self.assertEqual(self.blob.get("state"), (b"one", self.etag))
        raw = bytes(range(256)) * 9 + b"\n"
        second = self.blob.put("state", raw, self.etag)
        self.assertEqual(self.blob.get("state"), (raw, second))
        with self.assertRaises(cloud.Changed):  # Overtaken: 412.
            self.blob.put("state", b"late", self.etag)
        with self.assertRaises(cloud.Changed):  # There is one already.
            self.blob.put("state", b"new", None)
        with self.assertRaises(cloud.Changed):  # An update makes nothing new.
            self.blob.put("other", b"x", self.etag)
        self.assertIsNone(self.blob.get("other"))
        self.assertEqual(self.blob.get("state"), (raw, second))
        self.assertEqual({r["headers"].get("x-vercel-blob-access") for r in self.blob.asked() if r["method"] == "PUT"}, {"private"})

    def test_the_same_again_after_a_lost_answer(self):
        self.fails("lost", self.blob.put, "state", b"two", self.etag)
        with self.assertRaises(cloud.Changed):
            self.blob.put("state", b"two", self.etag)
        raw, etag = self.blob.get("state")
        self.assertEqual(raw, b"two")
        self.assertEqual(self.blob.put("state", b"two", etag), etag)  # The emulator's ETag is that of the content.
        self.assertEqual(self.blob.kept["state"][0], b"two")

    def test_reading_is_never_from_the_cache(self):
        code = ("import {get} from '@vercel/blob'; const g = await get(process.env.LINK, {access: 'private', token: process.env.TOKEN});"
                "process.stdout.write(await new Response(g.stream).text())")

        def cached():
            return subprocess.run(["node", "--input-type=module", "-e", code], cwd=FOLDER, capture_output=True, text=True, check=True, timeout=30, env={
                "PATH": os.environ["PATH"], "VERCEL_BLOB_API_URL": BASE + "/api/blob", "TOKEN": self.blob.token, "LINK": f"{BASE}/blob/{self.blob.store}/state"}).stdout
        self.assertEqual(cached(), "one")
        self.blob.put("state", b"two", self.etag)
        self.assertEqual(cached(), "one")  # So this service does show an old one to whoever does not ask properly.
        self.assertEqual(self.blob.get("state")[0], b"two")

    def test_nobody_reads_or_writes_without_the_right_token(self):
        other = Real()
        stranger = Real(token=f"vercel_blob_rw_{self.blob.store}x_{SECRET}")
        link = f"/blob/{self.blob.store}/state?cache=0"
        for headers in ({}, {"authorization": f"Bearer {other.token}"}):
            line = http.client.HTTPConnection(BASE.removeprefix("http://"), timeout=20)
            self.addCleanup(line.close)
            line.request("GET", link, headers=headers)
            self.assertEqual(line.getresponse().status, 403)
        self.assertIsNone(other.get("state"))
        self.assertIsNone(stranger.get("state"))
        for token in ("", "wrong", "vercel_blob_rw__x", f"vercel_blob_rw_../{self.blob.store}_x"):
            before = len(world("log"))
            self.fails(None, Real(token=token).get, "state")
            self.assertEqual(len(world("log")), before, token)

    def test_a_failure_is_said_and_changes_nothing(self):
        before = dict(self.blob.kept)
        for fault in ("busy", "error", "chatty", "page", "no etag", "away", "cut", "half"):
            with self.subTest(fault):
                self.fails(fault, self.blob.get, "state")
        for fault in ("busy", "error", "chatty", "page", "away", "cut"):
            for etag in (self.etag, None):
                with self.subTest(fault, etag=etag):
                    self.fails(fault, self.blob.put, "state", b"two", etag)
        for work in ((self.blob.get, "state"), (self.blob.put, "state", b"two", self.etag), (self.blob.put, "state", b"two", None)):
            self.fails("closed", *work, kind=cloud.Blocked)
        self.assertEqual(dict(self.blob.kept), before)
        self.assertFalse([r for r in world("log") if r["path"].startswith("/caught")])
        self.fails("no etag", self.blob.put, "state", b"two", self.etag)  # Written, but not known for certain.

    def test_one_put_is_one_request(self):
        for n, fault in enumerate(("cut", "error", "lost"), 2):  # The SDK would try the first two again by itself, and cloud.py would count too few.
            self.fails(fault, self.blob.put, "state", b"two", self.etag)
            self.assertEqual(len(self.blob.puts()), n)

    def test_no_answer_ends_in_time(self):
        self.blob.sdk.seconds = 1
        for work in ((self.blob.get, "state"), (self.blob.put, "state", b"two", self.etag)):
            self.assertNotIn("no answer", self.fails("silent", *work))  # The SDK was told to stop; it was not killed from outside.
        self.assertEqual(self.blob.kept["state"][0], b"one")

    def test_nothing_unsafe_is_even_sent(self):
        before = len(world("log"))
        for etag in ("", "one", 'W/"1"', '""', 0, False):  # Without a proper ETag the SDK would overwrite whatever is there.
            self.assertIn("Refused", self.fails(None, self.blob.put, "state", b"two", etag))
        self.assertIn("Refused", self.fails(None, self.blob.put, "state", b"", self.etag))
        self.assertIn("Refused", self.fails(None, self.blob.get, "../state"))
        self.assertIn("TypeError", self.fails(None, Real(address="").get, "state"))
        for address in ("https://vercel.com/api/blob", "http://127.0.0.1.example/api/blob", BASE.replace("http:", "https:"), "http://localhost/api/blob"):
            self.assertIn("Refused", self.fails(None, Real(address=address).get, "state"))  # By the adapter, not only by the guard.
        self.assertEqual(len(world("log")), before)

    def test_a_broken_helper_is_a_failure(self):
        for code in ("", "print('{}')", "print('[1]')", "print('{\"size\": 5}\\nab')", "print('{\"size\": 0}'); raise SystemExit(1)"):
            script = FOLDER / "broken.py"
            script.write_text(code, encoding="utf-8")
            self.fails(None, SdkBlob(script, BASE, self.blob.token, (sys.executable,)).get, "state")


class Boundary(unittest.TestCase):
    """What the service above cannot show, and why the adapter is as it is."""
    def test_the_emulator_itself_refuses_private(self):
        blob = Real()
        self.assertIn("BlobError", str(self.refused(blob)))
        self.assertEqual(dict(blob.kept), {})

    def refused(self, blob):
        with self.assertRaises(OSError) as caught:
            blob.under("as it is", blob.put, "state", b"one", None)
        return caught.exception

    def test_the_guard_stops_every_other_address(self):
        code = "await fetch('http://192.0.2.1/').catch((e) => console.log(e.cause?.message ?? e.message))"
        done = subprocess.run(["node", "--import", str(FOLDER / "video_blob_guard.mjs"), "--input-type=module", "-e", code], capture_output=True, text=True, timeout=30)
        self.assertEqual(done.stdout.strip(), "outside", done.stderr)

    def test_what_the_sdk_would_ask_the_real_service(self):
        done = subprocess.run(["node", "--import", str(FOLDER / "video_blob_guard.mjs"), "video_blob_probe.mjs"], cwd=FOLDER, capture_output=True, text=True, timeout=30,
                              env={"PATH": os.environ["PATH"], "VERCEL_BLOB_API_URL": BASE + "/api/blob"})
        self.assertEqual(done.returncode, 0, done.stderr)
        fresh, cached, update, empty, new = json.loads(done.stdout)
        # By name it asks the real host although another address is set. That is why the adapter reads by link.
        self.assertEqual(fresh["to"], "https://synthetic.private.blob.vercel-storage.com/state?cache=0")
        self.assertEqual(cached["to"], "https://synthetic.private.blob.vercel-storage.com/state")
        self.assertEqual(fresh["headers"]["authorization"], "Bearer vercel_blob_rw_synthetic_fake")
        rules = lambda r: tuple(r["headers"].get(h) for h in ("x-vercel-blob-access", "x-allow-overwrite", "x-if-match"))
        self.assertEqual((update["to"], update["method"]), (BASE + "/api/blob/?pathname=state", "PUT"))
        self.assertEqual(rules(update), ("private", "1", '"1"'))
        self.assertEqual(rules(empty), ("private", "1", None))  # An unconditional write. That is why the adapter refuses "".
        self.assertEqual(rules(new), ("private", "0", None))


if __name__ == "__main__":
    unittest.main()
