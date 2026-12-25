#!/usr/bin/env python3
"""Synthetic stand-in for the private archive server. Local use only. See docs/archive-ui.md.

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

HERE = pathlib.Path(__file__).parent
WEB = HERE / "web"
TYPES = {".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
         ".js": "text/javascript; charset=utf-8", ".png": "image/png",
         ".webmanifest": "application/manifest+json"}
FILES = {f"/{p.relative_to(WEB).as_posix()}": p for p in WEB.rglob("*") if p.is_file()}
FILES["/"] = WEB / "index.html"
CSP = ("default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; manifest-src 'self'; "
       "worker-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
COOKIE = "__Host-archive"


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


def delete_record(view, number):
    """Shows what #58's Archive.purge() leaves behind; False when there is no such record.

    A timeline line can stand for the same text from several sources, so all of them go.
    """
    line = next((t for t in view["timeline"] if number in [r["id"] for r in t["refs"]]), None)
    if not line:
        return False
    gone = {r["id"] for r in line["refs"]}
    view["timeline"].remove(line)
    view["marks"] = [m for m in view["marks"] if m["message"] not in gone]
    # A conclusion drawn partly from deleted text may still reveal it, so it goes as a whole.
    view["inferences"] = [i for i in view["inferences"] if not gone & {e["id"] for e in i["evidence"]}]
    days = {r["id"]: t["day"] for t in view["timeline"] for r in t["refs"]}
    for kind, least in (("repeats", 2), ("passages", 1)):
        for group in view[kind]:
            group["evidence"] = [i for i in group["evidence"] if i not in gone]
            group["days"] = sorted({days[i] for i in group["evidence"]})
        view[kind] = [g for g in view[kind] if len(g["days"]) >= least]
    return True


class Handler(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version, sys_version = "archive", ""

    def log_message(self, *args):
        """Nothing is logged: addresses, record ids and error text can all be sensitive."""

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
        if self.headers.get("X-Archive") == "1":
            return True
        self.data(403, {"error": "origin"})
        return False

    def do_GET(self):
        if not self.allowed_host():
            return
        if self.path == "/api/session":
            left = self.server.sessions.touch(self.key())
            return self.data(200 if left else 401, {"expires_in": left or 0})
        if self.path == "/api/archive":
            left = self.server.sessions.touch(self.key())
            if not left:
                return self.data(401, {"expires_in": 0})
            return self.data(200, {**self.server.archive, "expires_in": left})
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
        if not self.server.sessions.touch(self.key()):
            return self.data(401, {"expires_in": 0})
        found = re.fullmatch(r"/api/records/([0-9]{1,15})", self.path)
        if not found or not delete_record(self.server.archive, int(found[1])):
            return self.data(404, {"error": "not found"})
        self.data(200, {})


class Server(http.server.ThreadingHTTPServer):
    daemon_threads = True

    def __init__(self, port=0, idle=600, absolute=8 * 3600):
        super().__init__(("127.0.0.1", port), Handler)
        self.sessions = Sessions(idle, absolute)
        self.archive = json.loads((HERE / "synthetic.json").read_text(encoding="utf-8"))

    def handle_error(self, request, client_address):
        """Python's default prints a traceback, which could include content."""


def main():
    top = argparse.ArgumentParser(description=__doc__)
    top.add_argument("--port", type=int, default=8059)
    top.add_argument("--idle", type=float, default=600, help="seconds without use before the session ends")
    top.add_argument("--absolute", type=float, default=8 * 3600, help="longest session in seconds")
    args = top.parse_args()
    server = Server(args.port, args.idle, args.absolute)
    print(f"http://localhost:{server.server_port}/", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
