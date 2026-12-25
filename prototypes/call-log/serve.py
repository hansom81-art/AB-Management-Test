#!/usr/bin/env python3
"""Synthetic stand-in for the private call-log server. Local use only. See docs/call-log.md.

It has no real login: anyone who can reach this port can start a session. A real
deployment must put an identity check in front of it.
"""
import argparse
import http.server
import json
import pathlib
import re
import secrets
import time

import calls

HERE = pathlib.Path(__file__).parent
WEB = HERE / "web"
TYPES = {".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
         ".js": "text/javascript; charset=utf-8", ".png": "image/png",
         ".webmanifest": "application/manifest+json"}
FILES = {f"/{p.relative_to(WEB).as_posix()}": p for p in WEB.rglob("*") if p.is_file()}
FILES["/"] = WEB / "index.html"
CSP = ("default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; manifest-src 'self'; "
       "worker-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
COOKIE = "__Host-calls"


class Sessions:
    """Expiry is decided here, not by the browser or the cookie's lifetime."""

    def __init__(self, idle, absolute, clock=time.time):
        self.idle, self.absolute, self.clock, self.live = idle, absolute, clock, {}

    def start(self):
        now = self.clock()
        self.live = {k: v for k, v in self.live.items() if self.left(v, now) > 0}
        key = secrets.token_urlsafe(32)
        self.live[key] = {"start": now, "seen": now}
        return key

    def left(self, session, now):
        return min(session["seen"] + self.idle, session["start"] + self.absolute) - now

    def touch(self, key):
        """Seconds left after counting this visit, or None when the session is over."""
        session, now = self.live.get(key), self.clock()
        if not session or self.left(session, now) <= 0:
            self.live.pop(key, None)
            return None
        session["seen"] = now
        return self.left(session, now)

    def end(self, key):
        self.live.pop(key, None)


class Handler(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version, sys_version = "calls", ""

    def log_message(self, *args):
        """Nothing is logged: addresses, references and error text can all be sensitive."""

    def reply(self, status, body=b"", kind="application/json", cache="no-store", extra=()):
        self.send_response(status)
        for name, value in (("Content-Type", kind), ("Content-Length", str(len(body))),
                            ("Cache-Control", cache), ("Content-Security-Policy", CSP),
                            ("Referrer-Policy", "no-referrer"), ("X-Content-Type-Options", "nosniff"),
                            ("Cross-Origin-Resource-Policy", "same-origin"), *extra):
            self.send_header(name, value)
        self.end_headers()
        self.wfile.write(body)

    def data(self, status, value, extra=()):
        self.reply(status, json.dumps(value, ensure_ascii=False).encode(), extra=extra)

    def key(self):
        found = re.search(rf"(?:^|;\s*){COOKIE}=([\w-]+)", self.headers.get("Cookie", ""))
        return found[1] if found else None

    def allowed_host(self):
        # Stops another site from reaching this port through its own domain name.
        name = self.headers.get("Host", "").rsplit(":", 1)[0]
        if name in ("127.0.0.1", "localhost"):
            return True
        self.data(403, {"error": "host"})
        return False

    def from_app(self):
        # A page on another site cannot send this header without permission.
        if self.headers.get("X-Calls") == "1":
            return True
        self.data(403, {"error": "origin"})
        return False

    def do_GET(self):
        if not self.allowed_host():
            return
        if self.path == "/api/session":
            left = self.server.sessions.touch(self.key())
            return self.data(200 if left else 401, {"expires_in": left or 0})
        if self.path == "/api/calls":
            left = self.server.sessions.touch(self.key())
            if not left:
                return self.data(401, {"expires_in": 0})
            return self.data(200, {**calls.build(self.server.inbox), "expires_in": left})
        path = FILES.get(self.path)
        if not path:
            return self.data(404, {"error": "not found"})
        self.reply(200, path.read_bytes(), TYPES[path.suffix], "no-cache")

    def do_POST(self):
        if not self.allowed_host() or not self.from_app():
            return
        if self.path != "/api/session":
            return self.data(404, {"error": "not found"})
        self.server.sessions.end(self.key())
        cookie = f"{COOKIE}={self.server.sessions.start()}; Path=/; Secure; HttpOnly; SameSite=Strict"
        self.data(200, {}, [("Set-Cookie", cookie)])

    def do_DELETE(self):
        if not self.allowed_host() or not self.from_app():
            return
        if self.path == "/api/session":
            self.server.sessions.end(self.key())
            gone = f"{COOKIE}=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0"
            return self.data(200, {}, [("Set-Cookie", gone), ("Clear-Site-Data", '"cache", "storage"')])
        self.data(404, {"error": "not found"})


class Server(http.server.ThreadingHTTPServer):
    daemon_threads = True

    def __init__(self, port=0, idle=600, absolute=8 * 3600, inbox=HERE / "synthetic"):
        super().__init__(("127.0.0.1", port), Handler)
        self.sessions = Sessions(idle, absolute)
        self.inbox = pathlib.Path(inbox)

    def handle_error(self, request, client_address):
        """Python's default prints a traceback, which could include content."""


def main():
    top = argparse.ArgumentParser(description=__doc__)
    top.add_argument("--port", type=int, default=8064)
    top.add_argument("--idle", type=float, default=600, help="seconds without use before the session ends")
    top.add_argument("--absolute", type=float, default=8 * 3600, help="longest session in seconds")
    top.add_argument("--inbox", default=HERE / "synthetic", help="folder of call-batch/1 files")
    args = top.parse_args()
    server = Server(args.port, args.idle, args.absolute, args.inbox)
    print(f"http://localhost:{server.server_port}/", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
