#!/usr/bin/env python3
"""The screen for studio.py. See docs/media-studio.md.

It listens on this computer only. A phone reaches it through a private tunnel, never an open port.
"""
import argparse
import hmac
import http.server
import json
import os
import pathlib
import re
import secrets
import threading
import time

import studio

WEB = pathlib.Path(__file__).resolve().parent / "web"
TYPES = {".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8",
         ".svg": "image/svg+xml", ".png": "image/png", ".mp4": "video/mp4"}
FILES = {f"/{p.name}": p for p in WEB.iterdir() if p.is_file()}
FILES["/"] = WEB / "index.html"
CSP = ("default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; media-src 'self'; "
       "connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
COOKIE = "__Host-media"
KEEP = 30 * 86400


def pairing_code(home):
    """Made once and readable by this computer's user only."""
    path = home / "pairing-code"
    try:
        with os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w") as out:
            out.write(secrets.token_hex(8))
    except FileExistsError:
        pass
    return path.read_text().strip()


class Handler(http.server.BaseHTTPRequestHandler):
    protocol_version, server_version, sys_version = "HTTP/1.1", "media", ""
    timeout = 60

    def log_message(self, *args):
        """Nothing is logged: descriptions can be private."""

    def headers_out(self, status, kind, length, extra=()):
        self.send_response(status)
        for name, value in (("Content-Type", kind), ("Content-Length", str(length)), ("Cache-Control", "no-store"),
                            ("Content-Security-Policy", CSP), ("Referrer-Policy", "no-referrer"),
                            ("X-Content-Type-Options", "nosniff"), ("Cross-Origin-Resource-Policy", "same-origin"), *extra):
            self.send_header(name, value)
        self.end_headers()

    def data(self, status, value, extra=()):
        body = json.dumps(value, ensure_ascii=False).encode()
        self.headers_out(status, "application/json", len(body), extra)
        self.wfile.write(body)

    def file(self, path, extra=()):
        """Whole files and single ranges; phones ask for video in ranges."""
        size = path.stat().st_size
        start, end = 0, size - 1
        found = re.fullmatch(r"bytes=(\d*)-(\d*)", self.headers.get("Range", ""))
        partial = bool(found and (found[1] or found[2]))
        if partial:
            if found[1]:
                start, end = int(found[1]), min(int(found[2] or end), end)
            else:
                start = max(0, size - int(found[2]))
            if start > end:
                return self.headers_out(416, "text/plain", 0, [("Content-Range", f"bytes */{size}")])
            extra = [*extra, ("Content-Range", f"bytes {start}-{end}/{size}")]
        self.headers_out(206 if partial else 200, TYPES[path.suffix], end - start + 1, [("Accept-Ranges", "bytes"), *extra])
        with path.open("rb") as source:
            source.seek(start)
            left = end - start + 1
            while left and (block := source.read(min(left, 1 << 20))):
                self.wfile.write(block)
                left -= len(block)

    def signed_in(self):
        found = re.search(rf"(?:^|;\s*){COOKIE}=([\w-]+)", self.headers.get("Cookie", ""))
        return bool(found) and self.server.sessions.get(found[1], 0) > time.time()

    def allowed(self, change=False):
        # The Host check stops another site from reaching this port through its own name;
        # the extra header is one that a page on another site cannot send.
        if self.headers.get("Host", "").rsplit(":", 1)[0] not in self.server.names:
            self.close_connection = True
            self.data(403, {"error": "허용하지 않은 주소로 접속했습니다."})
        elif change and self.headers.get("X-Media") != "1":
            self.close_connection = True
            self.data(403, {"error": "이 화면에서만 요청할 수 있습니다."})
        else:
            return True
        return False

    def body(self):
        size = self.headers.get("Content-Length", "0")
        if not size.isdigit() or int(size) > 8192:
            self.close_connection = True
            raise studio.Refused("요청이 너무 큽니다.")
        try:
            value = json.loads(self.rfile.read(int(size)) or b"{}")
        except ValueError:
            value = None
        if not isinstance(value, dict):
            raise studio.Refused("요청 형식이 올바르지 않습니다.")
        return value

    def do_GET(self):
        if not self.allowed():
            return
        if self.path in FILES:
            return self.file(FILES[self.path])
        if not self.signed_in():
            return self.data(401, {"error": "연결 코드를 입력해 주세요."})
        try:
            if self.path == "/api/jobs":
                return self.data(200, {"jobs": self.server.studio.list(), "now": time.time()})
            if self.path == "/api/check":
                return self.data(200, studio.check(self.server.studio.home))
            found = re.fullmatch(r"/api/jobs/([\w-]+)/file", self.path)
            if found:
                job = self.server.studio.get(found[1])
                if job["state"] == "done":
                    return self.file(self.server.studio.folder(job["id"]) / job["result"])
        except (studio.Refused, FileNotFoundError):
            pass
        self.data(404, {"error": "찾을 수 없습니다."})

    def do_POST(self):
        if not self.allowed(change=True):
            return
        try:
            value = self.body()
            if self.path == "/api/session":
                return self.sign_in(value)
            if not self.signed_in():
                return self.data(401, {"error": "연결 코드를 입력해 주세요."})
            if self.path == "/api/jobs":
                request = studio.order(value.get("kind"), value.get("prompt", ""), value.get("size", "square"),
                                       value.get("seed"), value.get("source"))
                return self.data(201, self.server.studio.add(request))
            found = re.fullmatch(r"/api/jobs/([\w-]+)/stop", self.path)
            if found:
                return self.data(200, self.server.studio.stop(found[1]))
        except studio.Refused as error:
            return self.data(400, {"error": str(error)})
        self.data(404, {"error": "찾을 수 없습니다."})

    def do_DELETE(self):
        if not self.allowed(change=True):
            return
        if not self.signed_in():
            return self.data(401, {"error": "연결 코드를 입력해 주세요."})
        found = re.fullmatch(r"/api/jobs/([\w-]+)", self.path)
        if not found:
            return self.data(404, {"error": "찾을 수 없습니다."})
        try:
            self.server.studio.remove(found[1])
        except studio.Refused as error:
            return self.data(400, {"error": str(error)})
        self.data(200, {})

    def sign_in(self, value):
        server = self.server
        with server.guard:
            server.misses = [t for t in server.misses if t > time.time() - 600]
            if len(server.misses) >= 10:
                return self.data(429, {"error": "여러 번 틀렸습니다. 10분 뒤에 다시 해 주세요."})
            if not hmac.compare_digest(str(value.get("code", "")).strip().encode(), server.code.encode()):
                server.misses.append(time.time())
                return self.data(401, {"error": "연결 코드가 다릅니다."})
            key = secrets.token_urlsafe(32)
            server.sessions[key] = time.time() + KEEP
        self.data(200, {}, [("Set-Cookie", f"{COOKIE}={key}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age={KEEP}")])


class Server(http.server.ThreadingHTTPServer):
    daemon_threads = True

    def __init__(self, maker, port=0, names=()):
        super().__init__(("127.0.0.1", port), Handler)
        self.studio, self.code = maker, pairing_code(maker.home)
        self.names = {"127.0.0.1", "localhost", *names}
        self.sessions, self.misses, self.guard = {}, [], threading.Lock()

    def handle_error(self, request, client_address):
        """Python's default prints a traceback, which could include a description."""


def main():
    top = argparse.ArgumentParser(description=__doc__)
    top.add_argument("--port", type=int, default=8061)
    top.add_argument("--name", action="append", default=[], help="비공개 터널의 이름")
    args = top.parse_args()
    maker = studio.Studio()
    server = Server(maker, args.port, args.name)
    threading.Thread(target=maker.work, daemon=True).start()
    print(f"http://localhost:{server.server_port}/\n연결 코드 파일: {maker.home / 'pairing-code'}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        if maker.current:
            maker.stop(maker.current)


if __name__ == "__main__":
    main()
