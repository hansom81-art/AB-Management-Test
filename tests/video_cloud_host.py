"""Stands in for Vercel: a private Blob in memory and a server that hands requests to cloud.py. It talks to nobody.

Its answers follow the public description of the service. That the real one behaves the same is not shown by it.
"""
import copy
import http.server
import os
import pathlib
import random
import sys
import tempfile

APP = pathlib.Path(__file__).parents[1] / "prototypes" / "video-knowledge-archive"
sys.path[:0] = [str(APP), str(APP / "vercel")]
import cloud  # noqa: E402

serve = cloud.serve

OWNER, CRON = "synthetic-owner-" + "o" * 24, "synthetic-cron-" + "c" * 24


def many(count, points=0, minute=7):
    """An export with so many made-up videos, each with an analysis. points: lines of varied text added to it, about 100 letters each.
    `minute` of them at a time were kept in the same second, as a pasted list is."""
    import analyze
    import archive
    mock, chance = analyze.Mock(), random.Random(387)
    with tempfile.TemporaryDirectory() as folder:
        store = archive.Archive(pathlib.Path(folder) / "a.db")
        key = store.add(sorted(mock.videos)[0])["id"]
        store.begin(key)
        analyze.run(store, mock, key)
        base = store.latest(key)
    words = ["".join(chr(chance.randrange(0xAC00, 0xD7A4)) for _ in range(chance.randint(2, 4))) for _ in range(3000)]
    videos = []
    for n in range(count):
        made = copy.deepcopy(base)
        made["url"] = f"https://www.youtube.com/watch?v=SYNTH{n:06d}"
        content = made["parts"][0]["content"]
        content["title"], content["tags"] = f"[가상] 영상 {n:04d}", [f"묶음{n % 40}", "합성"]
        content["topics"] = content["topics"] + [{"title": "덧붙인 글", "points": [" ".join(chance.choices(words, k=25)) for _ in range(points)]}] if points else content["topics"]
        at = n // minute
        videos.append({"url": made["url"], "duration": made["duration"], "added": f"2026-{1 + at // 1440 // 28 % 12:02d}-{1 + at // 1440 % 28:02d}T{at // 60 % 24:02d}:{at % 60:02d}:00+00:00",
                       "title": None, "channel": "가상 채널", "tall": 0, "edit": {"interest": 3} if n % 100 == 0 else {}, "analyses": [{"analysis": made, "review": None}]})
    return {"schema": "video-archive/1", "exported_at": "2026-12-27T00:00:00+00:00", "videos": videos}


def fill(app, body):
    """Puts records in without the size limit of one request, which an owner would meet by sending several files."""
    def work(kept):
        with cloud.desk.opened(kept, app.now) as (kept, mine, _):
            mine.store.restore(body)
            mine.pack(kept)
    app.change(work)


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
    if os.environ.get("VIDEOS"):
        fill(server.cloud, many(int(os.environ["VIDEOS"]), 2, int(os.environ.get("SAME", 7))))
    print(f"http://127.0.0.1:{server.server_port}/", flush=True)
    server.serve_forever()
