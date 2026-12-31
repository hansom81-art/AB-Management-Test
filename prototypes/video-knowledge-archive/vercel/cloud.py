"""A candidate, not deployed anywhere: the archive with one private Blob as its only store. See docs/video-archive-app.md (#383).

The Blob holds what desk.py keeps in its folder: the newest desk-*.json and the briefs. Every request unpacks it into a
temporary folder, lets serve.py or desk.py do the work with their own rules, and puts the result back only if the Blob is
still the one that was read (ETag). So a request that fails anywhere has changed nothing.

Nothing here talks to Vercel. `blob` is whatever offers these two, and raises Changed, Blocked or OSError:
  get(name) -> (bytes, etag) or None        put(name, bytes, etag) -> etag; etag None: only if there is no such Blob yet
"""
import contextlib
import gzip
import hmac
import importlib.util
import io
import json
import pathlib
import re
import sys
import tempfile
import types
import urllib.parse
import zlib

APP = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(APP))
import desk  # noqa: E402
from archive import Bad  # noqa: E402

# By its path: other apps here have a serve.py as well, and one process may already have loaded theirs under that name.
spec = importlib.util.spec_from_file_location("video_archive_serve", APP / "serve.py")
serve = importlib.util.module_from_spec(spec)
spec.loader.exec_module(serve)

STATE, SCHEMA, COOKIE = "state", "bch-cloud/1", "bch-owner"
NAME = re.compile(r"(?:desk|brief)-[\w-]+\.(?:json|html)", re.A)
# Hobby: 2,000 writes and 10,000 reads a month, 10 GB out, and over any of them Vercel closes the store for 30 days, reading
# included. So writing stops early, and the Blob stays small enough that 10,000 reads are at most 10 GB. Reads are only noted:
# counting them for certain would itself take a write.
WRITES, SIZE, UNPACKED, BODY = 1500, 1_000_000, 30_000_000, 4_000_000  # BODY: a function takes and answers 4.5 MB.
TRIES = 3
STATUS = {**serve.STATUS, "limit": 503, "offline": 503, "damaged": 503, "no_store": 503, "too_large": 413}


class Changed(Exception):
    """Somebody else wrote first."""


class Blocked(Exception):
    """The host closed the store because a free limit was passed."""


def unpack(raw):
    """The stored state, or Bad("damaged"): it is never taken for an empty archive."""
    try:
        with gzip.GzipFile(fileobj=io.BytesIO(raw)) as file:
            text = file.read(UNPACKED + 1)
        body = json.loads(text) if len(text) <= UNPACKED else None
        if body["schema"] == SCHEMA and all(NAME.fullmatch(n) and type(t) is str for n, t in body["files"].items()):
            return body
    except (OSError, EOFError, ValueError, KeyError, TypeError, AttributeError, RecursionError, zlib.error):
        pass
    raise Bad("damaged")


class Cloud:
    def __init__(self, blob, owner, cron=None, now=desk.clock):
        """owner: the secret in the owner's cookie. cron: that of the schedule, only when it has to come over HTTP."""
        if any(len(s) < 32 for s in (owner, *([] if cron is None else [cron]))) or owner == cron:
            raise ValueError("two different secrets of 32 letters or more")  # An unset variable must not open the door.
        self.blob, self.owner, self.cron, self.now = blob, owner, cron, now
        self.reads = 0  # Since this process last wrote.

    # The store

    def read(self, name=STATE):
        self.reads += 1
        try:
            got = self.blob.get(name)
        except Blocked:
            raise Bad("limit") from None
        except OSError:
            raise Bad("offline") from None
        if got is None:
            raise Bad("no_store")
        return got

    def used(self, body, more):
        """The count for this month with `more` writes added, or a stop before the host's own."""
        month = f"{self.now():%Y-%m}"
        used = body["used"] if body["used"]["month"] == month else {"month": month, "writes": 0, "reads": 0}
        if used["writes"] + more > WRITES:
            raise Bad("limit", "writes")
        return {**used, "writes": used["writes"] + more, "reads": used["reads"] + self.reads}

    def put(self, name, raw, etag):
        try:
            self.blob.put(name, raw, etag)
        except Blocked:
            raise Bad("limit") from None
        except OSError:
            raise Bad("offline") from None  # Perhaps written all the same: doing it again adds nothing twice.

    def write(self, body, etag, less=False, copy=None, more=0):
        """The new state. less: it deletes, which stays possible in a full store. copy: (name, raw), kept first. more: writes since the state was read that it does not know of."""
        body = {**body, "used": self.used(body, 1 + more + bool(copy))}
        text = json.dumps(body, ensure_ascii=False).encode()
        raw = gzip.compress(text, mtime=0)
        if len(raw) > SIZE and not less or len(text) > UNPACKED:
            raise Bad("limit", "size")
        if copy:  # Without it the change does not happen.
            with contextlib.suppress(Changed):  # Another round of today was faster and kept one.
                try:
                    there = self.read(copy[0])[1]
                except Bad as bad:
                    if bad.code != "no_store":
                        raise
                    there = None
                self.put(*copy, there)
        self.put(STATE, raw, etag)
        self.reads = 0

    def begin(self):
        """Makes the empty store, once. An existing one is refused, never replaced."""
        with tempfile.TemporaryDirectory() as folder:
            kept = pathlib.Path(folder)
            work = desk.Desk(kept / "work", self.now)
            work.pack(kept)
            body = {"schema": SCHEMA, "used": {"month": "", "writes": 0, "reads": 0}, "files": self.files(kept)}
        try:
            self.write(body, None)
        except Changed:
            raise Bad("busy", "exists") from None

    @staticmethod
    def files(kept):
        newest = max(kept.glob("desk-*.json"))
        return {p.name: p.read_text(encoding="utf-8") for p in (newest, *sorted(kept.glob("brief-*.html")))}

    def change(self, work, backup=False, less=False):
        """Runs work(folder) on the newest state and keeps what it left there. Again from the start when somebody was faster."""
        spent = 0
        for _ in range(TRIES):
            raw, etag = self.read()
            body = unpack(raw)
            with tempfile.TemporaryDirectory() as folder:
                kept = pathlib.Path(folder)
                for name, text in body["files"].items():
                    (kept / name).write_text(text, encoding="utf-8")
                out = work(kept)
                files = self.files(kept)
            if files == body["files"]:
                return out
            copy = (f"backup-{self.now():%a}".lower(), raw) if backup else None  # One for each day of the week.
            try:
                self.write({**body, "files": files}, etag, less, copy, spent)
                return out
            except Changed:
                spent += 1 + backup
        raise Bad("busy")

    def restore(self, day):
        """Puts the copy of a weekday ("mon") back. What it replaces is kept as "backup-before", so this can be undone."""
        copy = unpack(self.read(f"backup-{day}")[0])
        with tempfile.TemporaryDirectory() as folder:
            for name, text in copy["files"].items():
                (pathlib.Path(folder) / name).write_text(text, encoding="utf-8")
            with desk.opened(folder, self.now):  # Reads all of it with the usual rules, or fails here.
                pass
        raw = etag = None
        try:
            raw, etag = self.read()
            copy["used"] = unpack(raw)["used"]
        except Bad as bad:  # Damaged or gone is the very reason to restore. The count is then the copy's.
            if bad.code not in ("damaged", "no_store"):
                raise
        try:
            self.write(copy, etag, less=True, copy=raw and ("backup-before", raw))
        except Changed:
            raise Bad("busy") from None

    # The two ways in

    def scheduled(self, get, every, days):
        """What the schedule runs, with no address of its own. get(channel) -> its feed."""
        def work(kept):
            got = desk.tick(kept, get, every, days, self.now)
            return {"collect": got["collect"], "brief": got["brief"] if type(got["brief"]) is str else "made", "unsent": got["unsent"]}
        return self.change(work, backup=True)

    def answer(self, method, target, headers, sent=b"", tick=None):
        """One HTTP request -> (status, JSON). Who asks is settled before the Blob is touched. tick: runs scheduled()."""
        head = {k.lower(): v for k, v in headers.items()}
        same = lambda a, b: hmac.compare_digest(a.encode(errors="replace"), b.encode(errors="replace"))
        url = urllib.parse.urlsplit(target)
        if url.path == "/cron/tick":  # Only the schedule: the owner's cookie does not count here, nor its secret below.
            if not self.cron or not tick or not same(head.get("authorization", ""), f"Bearer {self.cron}"):
                return 401, {"error": "login"}
            work = tick
        else:
            cookies = [c.strip().partition("=") for c in head.get("cookie", "").split(";")]
            if not any(name == COOKIE and same(value, self.owner) for name, _, value in cookies):
                return 401, {"error": "login"}
            if method != "GET" and head.get("x-archive") != "1":
                return 403, {"error": "origin"}
            work = lambda: self.api(method, url, sent)
        try:
            out = work()
            return (413, {"error": "too_large", "where": "answer"}) if len(json.dumps(out, ensure_ascii=False).encode()) > BODY else (200, out)
        except Bad as bad:
            return STATUS.get(bad.code, 400), {"error": bad.code, "where": bad.where}

    def api(self, method, url, sent):
        if len(sent) > BODY:
            raise Bad("too_large")
        try:
            body = json.loads(sent or b"{}")
        except (ValueError, RecursionError):
            raise Bad("not_json") from None
        if type(body) is not dict:
            raise Bad("not_json")

        def refuse(*_, **__):
            raise Bad("not_analysing")

        def work(kept):
            with desk.opened(kept, self.now) as (kept, mine, _):
                state = lambda: (mine.store.export()["videos"], json.dumps(mine.data, sort_keys=True))
                before = state()
                gone = re.fullmatch(r"/api/videos/([\w-]+)", url.path) if method == "DELETE" else None
                if gone:
                    mine.forget(gone[1])  # Or the next round would bring it back from its channel.
                    out = {}
                else:  # provider: keeps and never asks anybody, as serve.py does by default, not even YouTube for a title.
                    server = types.SimpleNamespace(store=mine.store, provider=types.SimpleNamespace(name="keep"), analyze=refuse)
                    out = serve.Handler.answer(types.SimpleNamespace(server=server, command=method), url, body)[0]
                if state() != before:
                    if method == "GET":
                        raise Bad("internal")
                    mine.pack(kept)
                return out
        return self.change(work, less=method == "DELETE")
