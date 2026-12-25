import contextlib
import http.client
import importlib.util
import io
import json
import pathlib
import struct
import subprocess
import tempfile
import threading
import unittest

ROOT = pathlib.Path(__file__).parents[1]
APP = ROOT / "prototypes" / "archive-ui"
WEB = APP / "web"
JOURNAL = ROOT / "prototypes" / "journal" / "journal.py"
spec = importlib.util.spec_from_file_location("archive_serve", APP / "serve.py")
serve = importlib.util.module_from_spec(spec)
spec.loader.exec_module(serve)


class ArchiveServer(unittest.TestCase):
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
        sent = {"X-Archive": "1", "Cookie": self.cookie, **{k.replace("_", "-"): v for k, v in headers.items()}}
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
        self.assertEqual(self.status("GET", "/api/archive"), 401)
        cookie = self.login().getheader("Set-Cookie")
        for part in ("__Host-", "Secure", "HttpOnly", "SameSite=Strict", "Path=/"):
            self.assertIn(part, cookie)
        reply, body = self.call("GET", "/api/archive")
        self.assertEqual((reply.status, reply.getheader("Cache-Control")), (200, "no-store"))
        self.assertEqual(json.loads(body)["schema"], "archive-view/1")
        self.assertEqual(self.status("GET", "/api/archive", Cookie="__Host-archive=guess"), 401)

    def test_idle_and_absolute_expiry(self):
        self.login()
        self.now += 599
        self.assertEqual(self.status("GET", "/api/session"), 200)
        self.now += 600
        self.assertEqual(self.status("GET", "/api/archive"), 401)
        self.login()
        for _ in range(8 * 3600 // 500):
            self.now += 500
            self.assertEqual(self.status("GET", "/api/session"), 200)
        self.now += 300
        self.assertEqual(self.status("GET", "/api/archive"), 401)

    def test_logout_ends_the_session_on_the_server(self):
        self.login()
        reply, _ = self.call("DELETE", "/api/session")
        self.assertIn("Max-Age=0", reply.getheader("Set-Cookie"))
        self.assertEqual(reply.getheader("Clear-Site-Data"), '"cache", "storage"')
        self.assertEqual(self.status("GET", "/api/archive"), 401)  # the old cookie is still sent

    def view(self):
        return json.loads(self.call("GET", "/api/archive")[1])

    def test_delete_removes_everything_derived(self):
        self.login()
        self.assertEqual(self.status("DELETE", "/api/records/7"), 200)
        self.assertEqual(self.status("DELETE", "/api/records/7"), 404)
        self.assertNotIn("골짜기는 지나가는", self.call("GET", "/api/archive")[1].decode())
        self.assertEqual(len(self.view()["inferences"]), 1)
        self.assertEqual(self.status("DELETE", "/api/records/1"), 200)
        left = self.view()
        self.assertEqual(left["inferences"], [])
        self.assertEqual([r["evidence"] for r in left["repeats"]], [[3, 12]])
        self.assertEqual(left["passages"][0]["days"], ["2026-02-09", "2026-12-20"])

    def test_delete_removes_every_source_of_a_line(self):
        self.server.archive["timeline"][0]["refs"].append({"id": 90, "ref": "other/x/1"})
        self.server.archive["marks"].append({**self.server.archive["marks"][0], "message": 90})
        self.login()
        self.assertEqual(self.status("DELETE", "/api/records/1"), 200)
        self.assertNotIn(90, [m["message"] for m in self.view()["marks"]])

    @unittest.skipUnless(JOURNAL.exists(), "#58의 prototypes/journal이 아직 없습니다")
    def test_matches_the_real_archive(self):
        spec = importlib.util.spec_from_file_location("journal", JOURNAL)
        journal = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(journal)
        sample = self.server.archive
        talks = {}
        for line in sample["timeline"]:
            _, talk, message = line["refs"][0]["ref"].split("/")
            talks.setdefault(talk, []).append({"id": message, "author": line["author"], "text": line["text"],
                                               "created_at": f"{line['day']}T12:00:00+09:00"})
        with tempfile.TemporaryDirectory() as tmp:
            source = pathlib.Path(tmp, "in.json")
            source.write_text(json.dumps([{"id": k, "messages": v} for k, v in talks.items()]))
            archive = journal.Archive(pathlib.Path(tmp, "private", "a.db"))
            self.addCleanup(archive.close)
            archive.grant("synthetic")
            archive.ingest("synthetic", source, 1800000000, "full")
            for m in sample["marks"]:
                archive.mark(m["message"], m["quote"], m["reflection"], m["label"])
            for i in sample["inferences"]:
                archive.add_inference({"text": i["text"], "evidence": i["evidence"]})
            for gone in (None, 7, 1):
                if gone:
                    archive.purge(gone)
                    serve.delete_record(sample, gone)
                made = archive.view()
                for view in (made, sample):
                    for item in view["marks"] + view["inferences"]:
                        item["at"] = 0
                self.assertEqual(made, {k: sample[k] for k in made}, gone)

    def test_other_sites_are_refused(self):
        self.login()
        self.assertEqual(self.status("DELETE", "/api/records/1", X_Archive=""), 403)
        self.assertEqual(self.status("GET", "/api/archive", Host="evil.example"), 403)
        self.assertEqual(self.status("GET", "/api/archive"), 200)

    def test_only_screen_files_are_served(self):
        for path in ("/serve.py", "/synthetic.json", "/../synthetic.json", "/%2e%2e/serve.py", "/web/app.js"):
            self.assertEqual(self.status("GET", path), 404, path)
        reply, _ = self.call("GET", "/")
        self.assertIn("frame-ancestors 'none'", reply.getheader("Content-Security-Policy"))

    def test_nothing_is_logged(self):
        out = io.StringIO()
        with contextlib.redirect_stderr(out), contextlib.redirect_stdout(out):
            self.login()
            self.call("DELETE", "/api/records/1")
            self.call("GET", "/none")
        self.assertEqual(out.getvalue(), "")


class ArchiveFiles(unittest.TestCase):
    def test_javascript(self):
        done = subprocess.run(["node", "--test", "tests/archive_ui.test.mjs"], cwd=ROOT,
                              capture_output=True, text=True, timeout=120)
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)

    def test_browser(self):
        if subprocess.run(["node", "-e", "require('playwright')"], cwd=ROOT, capture_output=True).returncode:
            self.skipTest("Playwright가 없습니다")
        done = subprocess.run(["node", "tests/archive_ui.browser.cjs"], cwd=ROOT,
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
        self.assertFalse(list((ROOT / "docs").rglob("synthetic.json")))
        # The one approved copy is the synthetic demo of #81, checked by test_logos_demo.py.
        shown = [p for p in (ROOT / "docs").rglob("*.js*") if "archive-view/1" in p.read_text()]
        self.assertEqual({p.relative_to(ROOT).as_posix() for p in shown},
                         {"docs/logos/demo.js", "docs/logos/model.js"})

    def test_data_is_synthetic(self):
        data = json.loads((APP / "synthetic.json").read_text())
        self.assertIs(data["synthetic"], True)
        for line in data["timeline"]:
            self.assertTrue(all(r["ref"].startswith("synthetic/") for r in line["refs"]))


if __name__ == "__main__":
    unittest.main()
