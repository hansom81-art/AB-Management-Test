#!/usr/bin/env python3
"""Video knowledge archive on this computer. See README.md.

It answers only on 127.0.0.1 and has no login: everyone who can use this computer's
account can read it. Do not put it on a network without an identity check in front.
"""
import argparse
import http.server
import json
import pathlib
import threading
import urllib.parse

import archive
import provider

HERE = pathlib.Path(__file__).parent
REPO = HERE.parents[1]
WEB = HERE / "web"
TYPES = {".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8"}
FILES = {f"/{p.name}": p for p in WEB.iterdir() if p.suffix in TYPES}
FILES["/"] = WEB / "index.html"
CSP = ("default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src data:; "
       "base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
LARGEST = 20_000_000
STATUS = {"not_found": 404, "busy": 409, "stale": 409, "weaker": 409}


class Handler(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version, sys_version = "archive", ""
    timeout = 30

    def log_message(self, *args):
        """Nothing is logged: addresses and searches show what someone watches."""

    def reply(self, status, body, kind="application/json", extra=()):
        self.send_response(status)
        for name, value in (("Content-Type", kind), ("Content-Length", str(len(body))),
                            ("Cache-Control", "no-store"), ("Content-Security-Policy", CSP),
                            ("Referrer-Policy", "no-referrer"), ("X-Content-Type-Options", "nosniff"),
                            ("Cross-Origin-Resource-Policy", "same-origin"), *extra):
            self.send_header(name, value)
        self.end_headers()
        self.wfile.write(body)

    def data(self, status, value, name=None):
        extra = [("Content-Disposition", f'attachment; filename="{name}"')] if name else []
        self.reply(status, json.dumps(value, ensure_ascii=False, indent=1 if name else None).encode(), extra=extra)

    def handle_one(self, answer):
        # Stops another site from reaching this port through its own domain name.
        if self.headers.get("Host", "").rsplit(":", 1)[0] not in ("127.0.0.1", "localhost"):
            self.close_connection = True
            return self.data(403, {"error": "host"})
        # A page on another site cannot send this header without permission.
        if self.command != "GET" and self.headers.get("X-Archive") != "1":
            self.close_connection = True
            return self.data(403, {"error": "origin"})
        try:
            answer(urllib.parse.urlsplit(self.path))
        except archive.Bad as problem:
            self.data(STATUS.get(problem.code, 400), {"error": problem.code, "where": problem.where})

    def body(self):
        size = self.headers.get("Content-Length", "")
        if not size.isdigit() or int(size) > LARGEST:
            self.close_connection = True
            raise archive.Bad("too_large")
        try:
            return archive.read_json(self.rfile.read(int(size)).decode("utf-8-sig"))
        except UnicodeDecodeError:
            raise archive.Bad("json") from None

    def fields(self, *names):
        value = self.body()
        archive.need(type(value) is dict and value.keys() <= set(names), "request")
        return value

    def do_GET(self):
        self.handle_one(self.get)

    def do_POST(self):
        self.handle_one(self.post)

    def get(self, where):
        store = self.server.store
        if where.path == "/api/videos":
            return self.data(200, {"synthetic": store.synthetic, "provider": self.server.provider.name,
                                   "categories": archive.CATEGORIES, **self.search(where.query)})
        if where.path == "/api/review":
            return self.data(200, store.review_request(), "review-request.json")
        if where.path == "/api/export":
            return self.data(200, store.export(), "archive-export.json")
        parts = where.path.split("/")
        if len(parts) == 4 and parts[:3] == ["", "api", "videos"]:
            return self.data(200, archive.view(store.get(parts[3])) | {"old": store.history(parts[3])})
        path = FILES.get(where.path)
        if not path:
            return self.data(404, {"error": "not_found"})
        self.reply(200, path.read_bytes(), TYPES[path.suffix])

    def search(self, query):
        want = {k: v[0].strip() for k, v in urllib.parse.parse_qs(query).items()}
        everything = [archive.view(r) for r in self.server.store.records()]
        words = want.get("q", "").casefold().split()
        found = []
        for item in everything:
            seen = item["analysis"] or {}
            if want.get("state") and item["state"] != want["state"]:
                continue
            if want.get("category") and seen.get("category") != want["category"]:
                continue
            if want.get("tag") and want["tag"] not in seen.get("tags", []):
                continue
            if words:
                text = archive.text_of(item)
                if not all(w in text for w in words):
                    continue
            found.append(item)
        tags = sorted({t for i in everything if i["analysis"] for t in i["analysis"]["tags"]})
        return {"total": len(everything), "tags": tags, "videos": found}

    def post(self, where):
        store, parts = self.server.store, where.path.split("/")
        if where.path == "/api/videos":
            sent = self.fields("url", "duration")
            record, new = store.add(sent.get("url"), sent.get("duration"))
            if new:
                self.server.start(record["id"])
            return self.data(201 if new else 200, {"id": record["id"], "new": new})
        if where.path == "/api/import":
            return self.data(200, {"items": store.take(self.body())})
        if len(parts) == 5 and parts[:3] == ["", "api", "videos"]:
            key, action = parts[3:]
            if action == "analyze":
                missing = self.fields("missing").get("missing", False)
                archive.need(type(missing) is bool, "request")
                self.server.start(key, missing)
                return self.data(202, {"id": key})
            if action == "edit":
                return self.data(200, archive.view(store.edit(key, self.body())))
            if action == "review":
                result = store.decide({**self.fields("digest", "decision", "reviewer", "note", "checks"), "id": key})
                return self.data(200, {"id": key, "result": result})
        self.data(404, {"error": "not_found"})


class Server(http.server.ThreadingHTTPServer):
    daemon_threads = True

    def __init__(self, store, source, port=0, sleep=None):
        super().__init__(("127.0.0.1", port), Handler)
        self.store, self.provider = store, source
        self.options = {"sleep": sleep} if sleep else {}
        self.turn = threading.Lock()   # one analysis at a time, to stay inside the free limits

    def start(self, key, missing=False):
        record = self.store.get(key)
        archive.need(record["url"], "no_source")
        before = record["analysis"] if missing else None
        archive.need(not missing or before and any(p["error"] for p in before["segments"]), "nothing_missing")
        self.store.begin(key)
        threading.Thread(target=self.work, args=(record, before), daemon=True).start()

    def work(self, record, before):
        try:
            with self.turn:
                made = provider.analyze(self.provider, record["url"], record["duration"], before, **self.options)
            self.store.store(made, running=True)
        except (provider.Failed, archive.Bad) as problem:
            self.store.fail(record["id"], problem.code)
        except Exception:
            self.store.fail(record["id"], "other")

    def handle_error(self, request, client_address):
        """Python's default prints a traceback, which could include content."""


def main():
    top = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    top.add_argument("--port", type=int, default=8069)
    top.add_argument("--db", type=pathlib.Path, help="default: ~/.video-archive/synthetic.db or real.db")
    top.add_argument("--real", action="store_true",
                     help="accept real videos and send their addresses to Gemini when GEMINI_API_KEY is set")
    args = top.parse_args()
    path = (args.db or pathlib.Path.home() / ".video-archive" / ("real.db" if args.real else "synthetic.db")).resolve()
    if args.real and path.is_relative_to(REPO):
        top.error("a real archive must not be inside this public repository")
    try:
        store = archive.Archive(path, synthetic=not args.real)
    except archive.Bad:
        top.error("this file belongs to the other mode (synthetic or real)")
    server = Server(store, provider.Gemini() if args.real else provider.Mock(), args.port)
    print(f"http://localhost:{server.server_port}/", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
