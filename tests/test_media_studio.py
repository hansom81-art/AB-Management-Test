"""The local image and video maker (#151): no cost, no network, nobody else's requests."""
import http.client
import json
import os
import pathlib
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from unittest import mock

ROOT = pathlib.Path(__file__).resolve().parents[1]
APP = ROOT / "prototypes" / "media-studio"
sys.path.insert(0, str(APP))
import serve  # noqa: E402
import studio  # noqa: E402

SEALED = studio.network_sealed()
# Stands in for sd-cli: reports what it could see and reach, then writes a tiny picture.
FAKE = r'''#!/usr/bin/python3
import os, re, socket, struct, sys, zlib
args = sys.argv[1:]
print("KEYS", sorted(k for k in os.environ if re.search("KEY|TOKEN|SECRET|PROXY", k, re.I)))
for host in ("1.1.1.1", "169.254.169.254"):
    try:
        socket.create_connection((host, 443), 3); print("REACHED", host)
    except OSError: print("BLOCKED", host)
steps = int(args[args.index("--steps") + 1])
steps = int(steps * float(args[args.index("--strength") + 1])) + 1 if "--strength" in args else steps
for i in range(1, steps + 1): print(f"\r  |==>  | {i}/{steps} -  0.01s/it", end="", flush=True)
if "wait" in args: import time; time.sleep(60)
print()
if "crash" in args: sys.exit(1)
w, h = (int(args[args.index(k) + 1]) for k in ("-W", "-H"))
part = lambda n, d: struct.pack(">I", len(d)) + n + d + struct.pack(">I", zlib.crc32(n + d))
open(args[args.index("-o") + 1], "wb").write(b"\x89PNG\r\n\x1a\n" + part(b"IHDR", struct.pack(">2I5B", w, h, 8, 0, 0, 0, 0))
    + part(b"IDAT", zlib.compress((b"\0" + b"\x80" * w) * h)) + part(b"IEND", b""))
'''


class Base(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.home = pathlib.Path(folder.name)

    def install(self):
        engine = studio.paths(self.home)["engine"]
        engine.parent.mkdir(parents=True)
        engine.write_text(FAKE)
        engine.chmod(0o755)
        (self.home / "model").mkdir()
        (self.home / "model.sha256").write_text(studio.MODEL["sha256"])
        need = mock.patch.dict(studio.NEED, ram=0, disk=0)
        need.start()
        self.addCleanup(need.stop)
        return studio.Studio(self.home)

    def make(self, maker, *request, **more):
        number = maker.add(studio.order(*request, **more))["id"]
        maker.one(number)
        return maker.get(number)


class Cost(Base):
    def test_no_paid_service_can_be_reached_or_chosen(self):
        for url in ("https://api.muapi.ai/api/v1/x", "https://api.openai.com/v1/images", "https://fal.run/x",
                    "https://api.replicate.com/v1/predictions", "http://registry-1.docker.io/v2/",
                    "https://registry-1.docker.io.evil.example/", "https://user@evil.example/registry-1.docker.io"):
            with self.subTest(url), self.assertRaises(studio.Refused):
                studio.allowed_url(url)
        code = "".join(p.read_text(encoding="utf-8") for p in APP.rglob("*") if p.suffix in (".py", ".js", ".html"))
        hosts = set(re.findall(r"https://([\w.-]+)", code))
        self.assertEqual(hosts, {"github.com", "registry-1.docker.io", "auth.docker.io"})
        self.assertNotRegex(code, r"(?i)muapi|api[_-]?key|runpod|replicate|fal\.ai")

    def test_a_redirect_to_an_unknown_host_is_refused(self):
        follow = studio.OnlyKnownHosts()
        with self.assertRaises(studio.Refused):
            follow.redirect_request(studio.urllib.request.Request("https://auth.docker.io/"), None, 302, "", {},
                                    "https://api.muapi.ai/")

    def test_without_a_sealed_network_nothing_runs(self):
        maker = self.install()
        with mock.patch.object(studio, "network_sealed", return_value=False), \
                mock.patch.object(studio.subprocess, "Popen") as start:
            job = self.make(maker, "image", "a boat")
        self.assertEqual(job["state"], "failed")
        self.assertIn("외부 접속", job["error"])
        start.assert_not_called()

    def test_a_failed_seal_is_noticed(self):
        # Other devices, an error, or no unshare program at all.
        lines = "Inter-|\n face |bytes\n    lo: 0 0\n"
        for result in (mock.Mock(returncode=0, stdout=lines + "  eth0: 1 1\n"), mock.Mock(returncode=1, stdout=lines)):
            with mock.patch.object(studio.subprocess, "run", return_value=result):
                self.assertFalse(studio.network_sealed())
        with mock.patch.object(studio.subprocess, "run", side_effect=FileNotFoundError):
            self.assertFalse(studio.network_sealed())

    @unittest.skipUnless(SEALED, "이 컴퓨터는 네트워크 격리를 허용하지 않음")
    def test_the_engine_sees_no_keys_and_no_network(self):
        maker = self.install()
        with mock.patch.dict(os.environ, {"MUAPI_KEY": "x", "OPENAI_API_KEY": "x", "HTTPS_PROXY": "http://127.0.0.1:1"}):
            job = self.make(maker, "image", "a boat", size="draft")
        self.assertEqual((job["state"], job["done"], job["total"]), ("done", studio.STEPS, studio.STEPS), job)
        log = (maker.folder(job["id"]) / "log.txt").read_text()
        self.assertIn("KEYS []", log)
        self.assertEqual(log.count("BLOCKED"), 2)
        self.assertNotIn("REACHED", log)


class Jobs(Base):
    def test_requests_are_checked(self):
        for bad in (("audio", "a"), ("image", " "), ("image", "a" * 501), ("image", "<lora:../../x:1>"),
                    ("image", "a", "huge"), ("image", "a", "square", True), ("image", "a", "square", -1)):
            with self.subTest(bad), self.assertRaises(studio.Refused):
                studio.order(*bad)

    def test_results_are_never_kept_inside_a_repository(self):
        (self.home / ".git").mkdir()
        with self.assertRaises(studio.Refused):
            studio.Studio(self.home / "media")

    def test_queue_survives_failure_and_restart(self):
        seen = []

        def run(job):
            seen.append(job["prompt"])
            if job["prompt"] == "bad":
                raise ValueError("secret detail")
            return "result.png"
        maker = studio.Studio(self.home, run)
        with mock.patch.object(studio.time, "strftime", side_effect=["20260101-000001", "20260101-000002"]):
            first, second = (maker.add(studio.order("image", p)) for p in ("bad", "good"))
        maker.work(once=True)
        self.assertEqual(seen, ["bad", "good"])
        self.assertEqual([maker.get(j["id"])["state"] for j in (first, second)], ["failed", "done"])
        self.assertNotIn("secret", maker.get(first["id"])["error"])
        maker.change(second["id"], state="running")
        self.assertEqual(studio.Studio(self.home, run).get(second["id"])["state"], "failed")

    def test_only_a_finished_image_becomes_a_video(self):
        maker = studio.Studio(self.home, lambda job: "result.png")
        image = maker.add(studio.order("image", "a", "wide"))
        with self.assertRaises(studio.Refused):
            maker.add(studio.order("video", "a", source=image["id"]))
        maker.one(image["id"])
        self.assertEqual(maker.add(studio.order("video", "a", source=image["id"]))["size"], "wide")
        with self.assertRaises(studio.Refused):
            maker.add(studio.order("video", "a", source="../../etc"))

    @unittest.skipUnless(SEALED and shutil.which("ffmpeg"), "네트워크 격리나 ffmpeg 없음")
    def test_video_from_an_image(self):
        maker = self.install()
        image = self.make(maker, "image", "a boat", size="draft")
        video = self.make(maker, "video", "a boat", source=image["id"])
        self.assertEqual((video["state"], video["done"]), ("done", video["total"]), video)
        facts = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "stream=codec_name,width,height,pix_fmt:format=duration",
                                "-of", "json", maker.folder(video["id"]) / "result.mp4"], capture_output=True, text=True)
        facts = json.loads(facts.stdout)
        self.assertEqual(facts["streams"], [{"codec_name": "h264", "width": 512, "height": 512, "pix_fmt": "yuv420p"}])
        self.assertGreater(float(facts["format"]["duration"]), 3)

    @unittest.skipUnless(SEALED, "이 컴퓨터는 네트워크 격리를 허용하지 않음")
    def test_a_running_job_can_be_stopped(self):
        maker = self.install()
        number = maker.add(studio.order("image", "wait"))["id"]
        worker = threading.Thread(target=maker.one, args=[number])
        worker.start()
        end = time.time() + 20
        while maker.get(number)["done"] < studio.STEPS and time.time() < end:
            time.sleep(.05)
        maker.stop(number)
        worker.join(10)
        self.assertFalse(worker.is_alive())
        self.assertEqual(maker.get(number)["state"], "cancelled")
        self.assertEqual(self.make(maker, "image", "crash")["state"], "failed")

    @unittest.skipUnless(SEALED, "이 컴퓨터는 네트워크 격리를 허용하지 않음")
    def test_the_engine_stops_with_the_program(self):
        self.install()
        code = ("import pathlib,studio,sys; studio.NEED.update(ram=0,disk=0); s=studio.Studio(pathlib.Path(sys.argv[1]));"
                "s.one(s.add(studio.order('image','wait'))['id'])")
        program = subprocess.Popen([sys.executable, "-c", code, self.home], cwd=APP)
        self.addCleanup(program.kill)

        def engines():
            return [p for p in pathlib.Path("/proc").glob("[0-9]*/cmdline")
                    if str(self.home / "engine").encode() in self.read(p)]
        end = time.time() + 20
        while not (engines() and any('"done": 18' in j.read_text() for j in self.home.glob("jobs/*/job.json"))) \
                and time.time() < end:
            time.sleep(.05)
        self.assertTrue(engines())
        program.kill()
        program.wait()
        time.sleep(.5)
        left = engines()
        for path in left:
            os.kill(int(path.parent.name), 9)
        self.assertEqual(left, [])

    @staticmethod
    def read(path):
        try:
            return path.read_bytes()
        except OSError:
            return b""


class Screen(Base):
    def setUp(self):
        super().setUp()

        def run(job):
            (self.home / "jobs" / job["id"] / "result.png").write_bytes(b"0123456789")
            return "result.png"
        self.maker = studio.Studio(self.home, run)
        self.server = serve.Server(self.maker)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)
        self.cookie = ""

    def call(self, method, path, body=None, **headers):
        link = http.client.HTTPConnection("127.0.0.1", self.server.server_port, timeout=10)
        self.addCleanup(link.close)
        sent = {"X-Media": "1", "Cookie": self.cookie, **{k.replace("_", "-"): v for k, v in headers.items()}}
        link.request(method, path, body and json.dumps(body), sent)
        reply = link.getresponse()
        return reply, reply.read()

    def login(self):
        reply, _ = self.call("POST", "/api/session", {"code": self.server.code})
        self.cookie = reply.getheader("Set-Cookie").split(";")[0]
        return reply.getheader("Set-Cookie")

    def test_only_this_computer_and_only_with_the_code(self):
        self.assertEqual(self.server.server_address[0], "127.0.0.1")
        self.assertEqual((self.home / "pairing-code").stat().st_mode & 0o777, 0o600)
        for method, path in (("GET", "/api/jobs"), ("GET", "/api/check"), ("POST", "/api/jobs"), ("DELETE", "/api/jobs/x")):
            self.assertEqual(self.call(method, path, {"kind": "image", "prompt": "a"})[0].status, 401, path)
        self.assertEqual(self.maker.list(), [])
        for part in ("__Host-", "Secure", "HttpOnly", "SameSite=Strict"):
            self.assertIn(part, self.login())
        self.assertEqual(self.call("GET", "/api/jobs")[0].status, 200)

    def test_other_sites_are_refused(self):
        self.login()
        self.assertEqual(self.call("GET", "/api/jobs", Host="evil.example")[0].status, 403)
        self.assertEqual(self.call("POST", "/api/jobs", {"kind": "image", "prompt": "a"}, X_Media="")[0].status, 403)

    def test_guessing_the_code_is_limited(self):
        tries = [self.call("POST", "/api/session", {"code": "0"})[0].status for _ in range(11)]
        self.assertEqual(tries, [401] * 10 + [429])

    def test_request_result_range_and_delete(self):
        self.login()
        reply, body = self.call("POST", "/api/jobs", {"kind": "image", "prompt": "a boat"})
        self.assertEqual(reply.status, 201)
        number = json.loads(body)["id"]
        self.assertEqual(self.call("GET", f"/api/jobs/{number}/file")[0].status, 404)
        self.assertEqual(self.call("DELETE", f"/api/jobs/{number}")[0].status, 400)
        self.maker.work(once=True)
        self.assertEqual(self.call("GET", f"/api/jobs/{number}/file")[1], b"0123456789")
        for asked, status, got in (("bytes=2-4", 206, b"234"), ("bytes=7-", 206, b"789"), ("bytes=-2", 206, b"89"),
                                   ("bytes=20-", 416, b"")):
            reply, body = self.call("GET", f"/api/jobs/{number}/file", Range=asked)
            self.assertEqual((reply.status, body), (status, got), asked)
        self.assertEqual(self.call("DELETE", f"/api/jobs/{number}")[0].status, 200)
        self.assertEqual(self.maker.list(), [])

    def test_bad_requests_get_an_answer(self):
        self.login()
        for body in ([1], {"kind": "image"}, {"kind": "image", "prompt": "a", "size": []}, {"kind": [], "prompt": "a"},
                     {"kind": "image", "prompt": "a", "source": {}}, {"kind": "image", "prompt": "a" * 9000}):
            self.assertEqual(self.call("POST", "/api/jobs", body)[0].status, 400, str(body)[:60])
        self.assertEqual(self.call("GET", "/../studio.py")[0].status, 404)

    def test_browser(self):
        found = subprocess.run(["node", "-e", "require('playwright')"], cwd=ROOT, capture_output=True)
        if found.returncode:
            self.skipTest("Playwright 없음")
        self.maker.run = lambda job: self.picture(job)
        threading.Thread(target=self.maker.work, daemon=True).start()
        done = subprocess.run(["node", "tests/media_studio.browser.cjs", f"http://localhost:{self.server.server_port}/",
                               self.server.code], cwd=ROOT, capture_output=True, text=True, timeout=120)
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)

    def picture(self, job):
        if job["prompt"] == "slow":
            self.maker.change(job["id"], done=2, total=8)
            while self.maker.get(job["id"])["state"] == "running":
                time.sleep(.05)
        if job["prompt"] == "fail":
            raise studio.Refused("엔진이 오류로 멈췄습니다.")
        shutil.copy(ROOT / "prototypes/archive-ui/web/icons/icon-512.png", self.maker.folder(job["id"]) / "result.png")
        return "result.png"


if __name__ == "__main__":
    unittest.main()
