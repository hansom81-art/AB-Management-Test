#!/usr/bin/env python3
"""Personal video knowledge archive, for this computer only. See docs/video-archive.md.

There is no login: anyone using this computer can open it. It listens on this computer
alone, so a phone cannot reach it without a separately approved private connection.
"""
import argparse
import http.server
import json
import pathlib
import re
import threading
import urllib.parse

import analyze
from archive import SECTIONS, Archive, Bad, now

WEB = pathlib.Path(__file__).parent / "web"
TYPES = {".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8",
         ".png": "image/png", ".webmanifest": "application/manifest+json"}
FILES = {f"/{p.relative_to(WEB).as_posix()}": p for p in WEB.rglob("*") if p.is_file()} | {"/": WEB / "index.html"}
CSP = ("default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; "
       "frame-src https://www.youtube-nocookie.com; "  # YouTube's own player, asked for only when it is tapped.
       "manifest-src 'self'; worker-src 'self'; "
       "base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
LARGEST = 20_000_000
STATUS = {"not_found": 404, "busy": 409, "stale": 409, "has_url": 409}


class Handler(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version, sys_version = "archive", ""

    def log_message(self, *args):
        """Nothing is logged: which videos someone keeps is personal."""

    def reply(self, status, body, kind="application/json", extra=()):
        self.send_response(status)
        for name, value in (("Content-Type", kind), ("Content-Length", str(len(body))), ("Cache-Control", "no-store"),
                            ("Content-Security-Policy", CSP), ("Referrer-Policy", "no-referrer"),
                            ("X-Content-Type-Options", "nosniff"), ("Cross-Origin-Resource-Policy", "same-origin"), *extra):
            self.send_header(name, value)
        self.end_headers()
        self.wfile.write(body)

    def data(self, status, value, extra=()):
        self.reply(status, json.dumps(value, ensure_ascii=False).encode(), extra=extra)

    def body(self):
        size = self.headers.get("Content-Length", "")
        if not size.isdecimal() or int(size) > LARGEST:
            self.close_connection = True  # The unread body would be taken for the next request.
            raise Bad("too_large")
        try:
            return json.loads(self.rfile.read(int(size)) or b"{}")
        except (ValueError, RecursionError):
            raise Bad("not_json") from None

    def handle_api(self):
        # Another site can neither use its own domain name to get here nor send this header.
        if self.headers.get("Host", "").rsplit(":", 1)[0] not in ("127.0.0.1", "localhost"):
            self.close_connection = True
            return self.data(403, {"error": "host"})
        url = urllib.parse.urlsplit(self.path)
        if self.command == "GET" and url.path in FILES:
            path = FILES[url.path]
            return self.reply(200, path.read_bytes(), TYPES[path.suffix])
        if self.command != "GET" and self.headers.get("X-Archive") != "1":
            self.close_connection = True
            return self.data(403, {"error": "origin"})
        try:
            sent = self.body() if self.command in ("POST", "PATCH") else {}
            if type(sent) is not dict:
                raise Bad("not_json")
            self.data(200, *self.answer(url, sent))
        except Bad as bad:
            self.data(STATUS.get(bad.code, 400), {"error": bad.code, "where": bad.where})

    do_GET = do_POST = do_PATCH = do_DELETE = handle_api

    def answer(self, url, sent):
        store, server = self.server.store, self.server
        path = re.fullmatch(r"/api/(\w+)(?:/([\w-]+)(?:/(\w+))?)?", url.path)
        route = (self.command, path and path[1], bool(path and path[2]), path and path[3])
        key = path and path[2]
        if route == ("GET", "videos", False, None):
            asked = dict(urllib.parse.parse_qsl(url.query))
            words = [asked.get(k, "") for k in ("q", "category", "tag", "state")]
            # Without "limit" the answer is everything, as it always was.
            found = (store.home() if asked.get("view") == "home" else
                     store.page(*words, asked.get("limit", ""), asked.get("cursor", "")) if {"limit", "cursor"} & asked.keys() else store.find(*words))
            return {**found, "provider": server.provider.name,
                    "examples": sorted(getattr(server.provider, "videos", []))},
        if route == ("GET", "export", False, None):
            name = f'attachment; filename="video-archive-{now()[:10]}.json"'
            return store.export(), [("Content-Disposition", name)]
        if route == ("POST", "import", False, None):
            return store.load(sent),
        if route == ("POST", "videos", False, None):
            done = store.add(sent.get("url"), sent.get("duration"))
            if done["created"]:
                if type(sent.get("title")) is str and sent["title"].strip():
                    store.edit(done["id"], {"title": sent["title"].strip()[:200]})
                if server.provider.name != "keep":  # Keeping asks nobody: the owner decides what YouTube learns (#310).
                    server.analyze(done["id"])
            return done,
        if route == ("GET", "videos", True, None):
            return {**store.get(key), "categories": sorted({*SECTIONS["words"], *store.find()["categories"]}), "provider": server.provider.name},
        if route == ("PATCH", "videos", True, None):
            store.edit(key, sent)
            return store.get(key),
        if route == ("DELETE", "videos", True, None):
            store.delete(key)
            return {},
        if route == ("GET", "videos", True, "packet"):
            return store.packet(key),
        if route == ("POST", "videos", True, "analyze"):
            server.analyze(key, fill=sent.get("fill") is True)
            return {},
        if route == ("POST", "videos", True, "about") and hasattr(server.provider, "about"):
            store.learn(key, **server.provider.about(store.get(key)["url"] or ""))
            return store.get(key),
        if route == ("POST", "videos", True, "url"):
            return store.attach(key, sent.get("url")),
        if route == ("POST", "videos", True, "decision"):
            return store.decide(key, sent.get("decision")),
        raise Bad("not_found")


class Server(http.server.ThreadingHTTPServer):
    daemon_threads = True

    def __init__(self, store, provider=None, port=0, limit=20):
        super().__init__(("127.0.0.1", port), Handler)
        self.store, self.provider, self.limit = Archive(store), provider or analyze.Mock(), limit
        self.store.recover()

    def analyze(self, key, fill=False):
        self.store.begin(key)
        threading.Thread(target=analyze.run, args=(self.store, self.provider, key, fill, self.limit), daemon=True).start()

    def handle_error(self, request, client_address):
        """Python's default prints a traceback, which could include content."""


def main():
    top = argparse.ArgumentParser(description=__doc__)
    top.add_argument("--port", type=int, default=8068)
    top.add_argument("--store", default="~/.video-knowledge-archive/archive.db", help="where records are kept")
    top.add_argument("--provider", choices=("keep", "mock", "gemini", "relay"), default="keep",
                     help="keep analyses nothing and asks YouTube for a title only when told to; gemini sends only the public test videos to Google and needs GEMINI_API_KEY; mock sends nothing; "
                          "relay takes public test videos only and leaves link and answer in a public log")
    top.add_argument("--relay-ref", default="main", help="branch whose gemini-check workflow answers the relay")
    top.add_argument("--daily", type=int, default=20, help="most Gemini requests in one day (UTC)")
    top.add_argument("--quick", action="store_true", help="gemini and relay: only the analysis (1 request), without translation and "
                     "the second look at sound and screen (up to 5 more)")
    args = top.parse_args()
    if args.provider == "relay":
        import gemini_relay  # Needs scripts/gemini-check, so only this choice loads it.
        provider = gemini_relay.Relay(args.relay_ref, deep=not args.quick)
    else:
        provider = {"keep": analyze.Keep, "gemini": lambda: analyze.Gemini(deep=not args.quick), "mock": analyze.Mock}[args.provider]()
    server = Server(args.store, provider, args.port, args.daily)
    print(f"http://localhost:{server.server_port}/", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
