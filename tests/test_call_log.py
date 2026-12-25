import contextlib
import http.client
import importlib.util
import io
import json
import pathlib
import struct
import subprocess
import sys
import threading
import unittest

ROOT = pathlib.Path(__file__).parents[1]
APP = ROOT / "prototypes" / "call-log"
WEB = APP / "web"
sys.path.insert(0, str(APP))
spec = importlib.util.spec_from_file_location("call_log_serve", APP / "serve.py")
serve = importlib.util.module_from_spec(spec)
spec.loader.exec_module(serve)


class CallServer(unittest.TestCase):
    def setUp(self):
        self.server = serve.Server()
        self.now = 1000.0
        self.server.sessions.clock = lambda: self.now
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)
        self.cookie = ""

    def call(self, method, path, **headers):
        link = http.client.HTTPConnection("127.0.0.1", self.server.server_port, timeout=10)
        self.addCleanup(link.close)
        sent = {"X-Calls": "1", "Cookie": self.cookie, **{k.replace("_", "-"): v for k, v in headers.items()}}
        link.request(method, path, headers=sent)
        reply = link.getresponse()
        return reply, reply.read()

    def login(self):
        reply, _ = self.call("POST", "/api/session")
        self.cookie = reply.getheader("Set-Cookie").split(";")[0]
        return reply

    def status(self, method, path, **headers):
        return self.call(method, path, **headers)[0].status

    def test_records_need_a_session_and_are_never_cacheable(self):
        self.assertEqual(self.status("GET", "/api/calls"), 401)
        cookie = self.login().getheader("Set-Cookie")
        for part in ("__Host-", "Secure", "HttpOnly", "SameSite=Strict", "Path=/"):
            self.assertIn(part, cookie)
        reply, body = self.call("GET", "/api/calls")
        self.assertEqual((reply.status, reply.getheader("Cache-Control")), (200, "no-store"))
        self.assertEqual(json.loads(body)["schema"], "call-view/1")
        self.assertEqual(self.status("GET", "/api/calls", Cookie="__Host-calls=guess"), 401)

    def test_idle_and_absolute_expiry(self):
        self.login()
        self.now += 599
        self.assertEqual(self.status("GET", "/api/session"), 200)
        self.now += 600
        self.assertEqual(self.status("GET", "/api/calls"), 401)
        self.login()
        for _ in range(8 * 3600 // 500):
            self.now += 500
            self.assertEqual(self.status("GET", "/api/session"), 200)
        self.now += 300
        self.assertEqual(self.status("GET", "/api/calls"), 401)

    def test_logout_ends_the_session_on_the_server(self):
        self.login()
        reply, _ = self.call("DELETE", "/api/session")
        self.assertIn("Max-Age=0", reply.getheader("Set-Cookie"))
        self.assertEqual(reply.getheader("Clear-Site-Data"), '"cache", "storage"')
        self.assertEqual(self.status("GET", "/api/calls"), 401)  # the old cookie is still sent

    def test_other_sites_are_refused(self):
        self.login()
        self.assertEqual(self.status("DELETE", "/api/session", X_Calls=""), 403)
        self.assertEqual(self.status("GET", "/api/calls", Host="evil.example"), 403)
        self.assertEqual(self.status("GET", "/api/calls"), 200)

    def test_only_screen_files_are_served(self):
        for path in ("/serve.py", "/calls.py", "/synthetic/batch-001.json", "/../synthetic/batch-001.json", "/%2e%2e/serve.py", "/web/app.js"):
            self.assertEqual(self.status("GET", path), 404, path)
        reply, _ = self.call("GET", "/")
        self.assertIn("frame-ancestors 'none'", reply.getheader("Content-Security-Policy"))

    def test_nothing_is_logged(self):
        out = io.StringIO()
        with contextlib.redirect_stderr(out), contextlib.redirect_stdout(out):
            self.login()
            self.call("GET", "/api/calls")
            self.call("GET", "/none")
        self.assertEqual(out.getvalue(), "")


class CallFiles(unittest.TestCase):
    def test_javascript(self):
        done = subprocess.run(["node", "--test", "tests/call_log.test.mjs"], cwd=ROOT,
                              capture_output=True, text=True, timeout=120)
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)

    def test_browser(self):
        if subprocess.run(["node", "-e", "require('playwright')"], cwd=ROOT, capture_output=True).returncode:
            self.skipTest("Playwright가 없습니다")
        done = subprocess.run(["node", "tests/call_log.browser.cjs"], cwd=ROOT,
                              capture_output=True, text=True, timeout=240)
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)

    def test_installable(self):
        manifest = json.loads((WEB / "manifest.webmanifest").read_text())
        self.assertEqual((manifest["start_url"], manifest["scope"], manifest["display"], manifest["lang"]),
                         ("./", "./", "standalone", "ko"))
        self.assertNotIn("orientation", manifest)  # must follow folding and unfolding
        kinds = set()
        for icon in manifest["icons"]:
            width, height = struct.unpack(">II", (WEB / icon["src"]).read_bytes()[16:24])
            self.assertEqual(f"{width}x{height}", icon["sizes"])
            kinds.add((icon["sizes"], icon["purpose"]))
        self.assertEqual(kinds, {(s, p) for s in ("192x192", "512x512") for p in ("any", "maskable")})
        self.assertIn('crossorigin="use-credentials"', (WEB / "index.html").read_text())

    def test_screen_code_keeps_nothing(self):
        for path in WEB.glob("*.js"):
            code = path.read_text()
            self.assertNotRegex(code, r"innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(")
            self.assertNotRegex(code, r"localStorage|sessionStorage|indexedDB|document\.cookie|console\.|"
                                      r"pushState|replaceState|location\.(hash|search)|sendBeacon")
            self.assertNotRegex(code, r"(?i)authorization|bearer|password|api[_-]?key|https?://")
        self.assertNotIn('"api', (WEB / "sw.js").read_text())

    def test_outside_the_folder_pages_would_publish(self):
        self.assertFalse(list((ROOT / "docs").rglob("batch-*.json")))

    def test_data_is_synthetic(self):
        files = list((APP / "synthetic").glob("*.json"))
        self.assertTrue(files)
        for path in files:
            batch = json.loads(path.read_text(encoding="utf-8"))
            self.assertIs(batch["synthetic"], True)
            self.assertTrue(all(c["ref"].startswith("syn-") for c in batch["calls"]))


if __name__ == "__main__":
    unittest.main()
