"""Stands in for Vercel: a private Blob in memory and a server that hands requests to cloud.py. It talks to nobody.

Its answers follow the public description of the service. That the real one behaves the same is not shown by it.
"""
import http.server
import pathlib
import sys

APP = pathlib.Path(__file__).parents[1] / "prototypes" / "video-knowledge-archive"
sys.path[:0] = [str(APP), str(APP / "vercel")]
import cloud  # noqa: E402
import serve  # noqa: E402

OWNER, CRON = "synthetic-owner-" + "o" * 24, "synthetic-cron-" + "c" * 24


class Blob:
    """before: runs ahead of a write, as another request would. lose: the write is made, its answer is not received."""
    def __init__(self):
        self.kept, self.count, self.log = {}, 0, []
        self.before = self.lose = self.fail = None

    def get(self, name):
        self.log.append(("get", name))
        if self.fail:
            raise self.fail
        return self.kept.get(name)

    def put(self, name, raw, etag):
        self.log.append(("put", name))
        if self.before:
            other, self.before = self.before, None
            other()
        if self.fail:
            raise self.fail
        if (self.kept[name][1] if name in self.kept else None) != etag:
            raise cloud.Changed
        self.count += 1
        self.kept[name] = raw, f'"{self.count}"'
        if self.lose:
            self.lose = None
            raise TimeoutError
        return self.kept[name][1]

    def puts(self):
        return [name for what, name in self.log if what == "put"]


class Handler(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    reply, data = serve.Handler.reply, serve.Handler.data

    def log_message(self, *args):
        pass

    def do(self):
        sent = self.rfile.read(int(self.headers.get("Content-Length", 0)))
        path = serve.FILES.get(self.path) if self.command == "GET" else None
        if path:
            return self.reply(200, path.read_bytes(), serve.TYPES[path.suffix])
        self.data(*self.server.cloud.answer(self.command, self.path, self.headers, sent))

    do_GET = do_POST = do_PATCH = do_DELETE = do


if __name__ == "__main__":
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    server.cloud = cloud.Cloud(Blob(), OWNER)
    server.cloud.begin()
    print(f"http://127.0.0.1:{server.server_port}/", flush=True)
    server.serve_forever()
