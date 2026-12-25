#!/usr/bin/env python3
"""Trades review requests and answers with another program through files. See docs/video-exchange.md.

It uses no network. With --shared it also copies the request and answer files to and from a
folder that another program, such as Google Drive for desktop, keeps in step. Whoever can write into the inbox can answer, so an answer never proves
who wrote it or that the video was opened; what is stored says so.
"""
import argparse
import contextlib
import hashlib
import json
import os
import pathlib
import secrets
import sqlite3
import stat
import subprocess
import sys
import tempfile
import time

import analyze
from archive import Archive, Bad, check, observed, standing

LARGEST = 2_000_000
SETTLE = 2  # seconds a file must have been left alone, for writers that cannot rename
HOURS, ATTEMPTS = 24, 3
REVIEWER = "GPT"
OPENED = f"{REVIEWER} (파일로 받음, 작성자 미확인, 원본 열람은 답의 주장)"
UNOPENED = f"{REVIEWER} (파일로 받음, 작성자 미확인, 원본 미열람)"
SIMULATED = "모의 검수 (실제 검수 아님)"
HOW = ("packet.how에 따라 검토하고 answer_form을 채워 answer_form 전체를 새 JSON 파일로 돌려준다. packet.answer는 "
       "answer_form.review에 이미 들어 있다. original은 원본 영상을 직접 열어 본 경우에만 opened로 바꾼다. "
       "simulated는 시험용 가짜 답일 때만 true로 한다. 임시 이름으로 쓴 뒤 이름을 .json으로 바꾼다.")
ANSWER = {
    "type": "object", "additionalProperties": False,
    "required": ["schema", "request", "original", "simulated", "review"],
    "properties": {
        "schema": {"const": "video-exchange-answer/1"},
        "request": {"type": "string", "pattern": "^[0-9a-f]{32}$"},
        "original": {"type": "string", "enum": ["opened", "not_opened"]},
        "simulated": {"type": "boolean"},
        "review": {"$ref": "#/$defs/review"}}}
TABLE = """CREATE TABLE IF NOT EXISTS requests (n INTEGER PRIMARY KEY, request TEXT UNIQUE NOT NULL, video TEXT NOT NULL,
  analysis TEXT NOT NULL, issued REAL NOT NULL, expires REAL NOT NULL, state TEXT NOT NULL DEFAULT 'waiting',
  answer TEXT, original TEXT, simulated INTEGER)"""
TAKEN = "CREATE TABLE IF NOT EXISTS taken (name TEXT, hash TEXT, PRIMARY KEY (name, hash))"


class Exchange:
    def __init__(self, folder, store, clock=time.time, shared=None):
        folder = pathlib.Path(folder).expanduser().resolve()
        shared = shared and pathlib.Path(shared).expanduser().resolve()
        # This repository is public; what someone watches must not be able to land in a checkout.
        if any((p / ".git").exists() for f in (folder, shared) if f for p in (f, *f.parents)):
            raise PermissionError("the exchange folder may not be inside a git repository")
        if shared and (shared == folder or folder in shared.parents or shared in folder.parents):
            raise PermissionError("the shared folder must be separate: the private one holds more than requests")
        self.folder, self.store, self.clock, self.shared = folder, store, clock, shared
        for path in (folder, *(folder / n for n in ("outbox", "inbox", "spool", "done", "refused"))):
            path.mkdir(mode=0o700, parents=True, exist_ok=True)
            path.chmod(0o700)
        (folder / "state.db").touch(mode=0o600)
        with self.db() as db:
            db.execute(TABLE)
            db.execute(TAKEN)

    @contextlib.contextmanager
    def db(self):
        """Holds the only write lock, so two running copies cannot handle the same file at once."""
        with contextlib.closing(sqlite3.connect(self.folder / "state.db", timeout=10, isolation_level=None)) as db:
            db.row_factory = sqlite3.Row
            db.execute("BEGIN IMMEDIATE")
            try:
                yield db
            except BaseException:
                db.execute("ROLLBACK")
                raise
            db.execute("COMMIT")

    def latest(self, video):
        """The newest analysis with its hash and review, or None."""
        with self.store.db() as db:
            row = db.execute("SELECT a.*, v.url FROM analyses a JOIN videos v ON v.id = a.video WHERE video = ? ORDER BY n DESC",
                             (video,)).fetchone()
        if not row:
            return None
        body = json.loads(row["body"])
        return {"hash": row["hash"], "body": body,
                "review": standing(json.loads(row["review"]), body, video, row["url"]) if row["review"] else None}

    # Asking

    def send(self, video):
        if not self.store.get(video)["url"]:
            raise Bad("no_url")
        last = self.latest(video)
        if not last:
            raise Bad("no_analysis")
        if last["review"]:
            raise Bad("already_reviewed")
        if not observed(last["body"]):
            raise Bad("no_original")  # The model saw neither picture nor sound, so there is nothing to confirm.
        self.tidy()
        with self.db() as db:
            same = db.execute("SELECT * FROM requests WHERE video = ? AND analysis = ? ORDER BY n", (video, last["hash"])).fetchall()
            row = next((r for r in same if r["state"] == "waiting"), None)
            created = row is None
            if created:
                if sum(r["state"] in ("timed_out", "held") for r in same) >= ATTEMPTS:
                    raise Bad("attempts")
                row = {"request": secrets.token_hex(16), "expires": self.clock() + HOURS * 3600}
                db.execute("INSERT INTO requests (request, video, analysis, issued, expires) VALUES (?, ?, ?, ?, ?)",
                           (row["request"], video, last["hash"], self.clock(), row["expires"]))
        self.tidy()
        return {"request": row["request"], "expires": row["expires"], "created": created}

    def outgoing(self, row):
        return self.folder / "outbox" / f"{row['request']}.json"

    def publish(self, row):
        """The file appears under its name only when it is complete."""
        packet = self.store.packet(row["video"])
        body = {"schema": "video-exchange-request/1", "request": row["request"], "expires": row["expires"], "how": HOW,
                "packet": packet, "answer_form": {
                    "schema": "video-exchange-answer/1", "request": row["request"], "original": "not_opened",
                    "simulated": False, "review": packet["answer"]}}
        write(self.folder / "spool" / f"{row['request']}.tmp", self.outgoing(row), body)

    def tidy(self):
        """Ends requests nobody can answer any more and puts back files that a crash kept from being written."""
        ended = []
        with self.db() as db:
            for row in db.execute("SELECT * FROM requests WHERE state = 'waiting' ORDER BY n").fetchall():
                last = self.latest(row["video"])
                state = ("stale" if not last or last["hash"] != row["analysis"] else "superseded" if last["review"]
                         else "timed_out" if self.clock() > row["expires"] else None)
                if state:
                    db.execute("UPDATE requests SET state = ? WHERE n = ?", (state, row["n"]))
                    ended.append({"request": row["request"], "result": state, "code": None})
                elif not self.outgoing(row).exists():
                    self.publish(row)
            waiting = {r["request"] for r in db.execute("SELECT request FROM requests WHERE state = 'waiting'")}
            for path in (self.folder / "outbox").glob("*.json"):
                if path.stem not in waiting:
                    path.unlink()
        return ended

    # Passing on

    def carry(self):
        """Copies new answers in and open requests out. In the shared folder it only ever removes its own requests."""
        inbox, outbox = self.shared / "inbox", self.shared / "outbox"
        if not (inbox.is_dir() and outbox.is_dir()):
            raise Bad("no_shared_folder")  # Not created here: the program that syncs it may just not be running.
        for path in sorted(inbox.glob("*.json")):
            with contextlib.suppress(FileNotFoundError):
                info = path.lstat()
                if not stat.S_ISREG(info.st_mode):
                    continue
                with path.open("rb") as file:
                    raw = file.read(LARGEST + 1)  # One byte too many, so that it is refused later on.
                self.bring(path.name, raw, info.st_mtime)
        with self.db() as db:
            for row in db.execute("SELECT * FROM requests ORDER BY n").fetchall():
                there, draft = outbox / self.outgoing(row).name, outbox / f"{row['request']}.part"
                if row["state"] != "waiting":
                    there.unlink(missing_ok=True)
                    draft.unlink(missing_ok=True)
                elif not there.exists() and self.outgoing(row).exists():
                    write(draft, there, json.loads(self.outgoing(row).read_text(encoding="utf-8")))

    def bring(self, name, raw, changed):
        """The original stays where it is, so what was already taken is remembered by name and content."""
        seen = (name, hashlib.sha256(raw).hexdigest())
        with self.db() as db:
            if db.execute("SELECT 1 FROM taken WHERE (name, hash) = (?, ?)", seen).fetchone():
                return
            draft = self.folder / "inbox" / f"{secrets.token_hex(16)}.part"
            try:
                draft.write_bytes(raw)
                draft.chmod(0o600)
                os.utime(draft, (changed, changed))  # When it was written decides whether it was in time.
                draft.replace(draft.with_suffix(".json"))
            finally:
                draft.unlink(missing_ok=True)
            db.execute("INSERT INTO taken VALUES (?, ?)", seen)

    def turn(self):
        """One complete pass: answers in, handled, and the shared requests brought up to date."""
        if not self.shared:
            return self.sync()
        self.carry()
        done = self.sync()
        self.carry()
        return done

    # Receiving

    def sync(self):
        """Handles every answer that has arrived. Safe to stop and run again at any point."""
        done = []
        # Files left in the spool were taken by a run that did not finish.
        for path in [*sorted((self.folder / "spool").glob("*.json")), *sorted((self.folder / "inbox").glob("*.json"))]:
            result = self.receive(path)
            if result:
                done.append(result)
        return done + self.tidy()

    def receive(self, path):
        with self.db() as db:
            try:
                info = path.lstat()
                if not stat.S_ISREG(info.st_mode):
                    return None
                if path.parent.name == "inbox":
                    if abs(self.clock() - info.st_mtime) < SETTLE:
                        return None
                    # Names in the inbox are someone else's choice, so they are not kept.
                    path = path.replace(self.folder / "spool" / f"{secrets.token_hex(16)}.json")
                    path.chmod(0o600)
            except FileNotFoundError:
                return None  # Another running copy took it.
            request = None
            try:
                try:
                    body = read(path, info.st_size)
                except FileNotFoundError:
                    return None  # Another running copy finished it after we looked.
                request = body["request"]
                result, code = self.apply(db, body, info.st_mtime), None
                if result == "held":
                    code = "original_not_opened"
            except Bad as bad:
                result, code = "refused", bad.code
        self.shelve(path, result, code)
        return {"request": request, "result": result, "code": code}

    def apply(self, db, body, arrived):
        row = db.execute("SELECT * FROM requests WHERE request = ?", (body["request"],)).fetchone()
        if not row:
            raise Bad("unknown_request")
        # A reviewer asked again words its notes anew; the same verdict is still the same answer.
        same = {**body, "review": {k: v for k, v in body["review"].items() if k not in ("reviewed_at", "notes", "plain", "use")}}
        mark = hashlib.sha256(json.dumps(same, ensure_ascii=False, sort_keys=True).encode()).hexdigest()
        if row["answer"] == mark:
            return "duplicate"
        if row["state"] != "waiting":
            raise Bad({"timed_out": "late", "stale": "stale", "superseded": "already_reviewed"}.get(row["state"], "closed"))
        if arrived > row["expires"]:
            raise Bad("late")
        review = body["review"]
        if (review["video"], review["analysis"]) != (row["video"], row["analysis"]):
            raise Bad("mismatch")
        if review["reviewer"] != REVIEWER:
            raise Bad("reviewer")  # Above all, nobody else may sign as the owner.
        last, opened = self.latest(row["video"]), body["original"] == "opened"
        if not last or last["hash"] != row["analysis"]:
            raise Bad("stale")
        review = {**review, "reviewer": SIMULATED if body["simulated"] else OPENED if opened else UNOPENED}
        if last["review"] and last["review"] != review:
            raise Bad("already_reviewed")
        if body["simulated"] and not last["body"]["synthetic"]:
            raise Bad("simulated")
        if opened and last["body"]["synthetic"]:
            raise Bad("false_original")  # There is no such video.
        state = "applied"
        if review["decision"] == "approved" and not opened and not body["simulated"]:
            state = "held"
        elif not last["review"]:  # Already there when an earlier run stopped right after this step.
            self.store.review(review)
        self.settle(db, row, state, body, mark)
        return state

    @staticmethod
    def settle(db, row, state, body, mark):
        db.execute("UPDATE requests SET state = ?, answer = ?, original = ?, simulated = ? WHERE n = ?",
                   (state, mark, body["original"], body["simulated"], row["n"]))

    def shelve(self, path, result, code):
        """Kept, so that the owner can see what came in and why it was not used."""
        name = f"{code}-{path.name}" if result == "refused" else path.name
        with contextlib.suppress(FileNotFoundError):
            path.replace(self.folder / ("refused" if result == "refused" else "done") / name)

    def status(self):
        with self.db() as db:
            return [{**{k: r[k] for k in ("request", "video", "state", "issued", "expires", "original")},
                     "simulated": None if r["simulated"] is None else bool(r["simulated"])}
                    for r in db.execute("SELECT * FROM requests ORDER BY n")]


def write(draft, path, body):
    try:
        with open(os.open(draft, os.O_CREAT | os.O_WRONLY | os.O_TRUNC, 0o600), "w", encoding="utf-8") as file:
            json.dump(body, file, ensure_ascii=False, indent=1)
            file.flush()
            os.fsync(file.fileno())
        os.replace(draft, path)
    finally:
        draft.unlink(missing_ok=True)


def read(path, size):
    if size > LARGEST:
        raise Bad("too_large")
    try:
        body = json.loads(path.read_bytes())
        json.dumps(body, ensure_ascii=False).encode()  # Broken characters could not be stored later.
    except (ValueError, RecursionError):
        raise Bad("not_json") from None
    check(body, ANSWER)
    return body


def show(found):
    for item in found:
        print(json.dumps(item, ensure_ascii=False), flush=True)


def watch(box, every, wait=time.sleep):
    """Repeats until stopped. A folder that is away for a while is reported once and tried again."""
    trouble = None
    while True:
        try:
            show(box.turn())
            now = None
        except Bad as bad:
            now = bad.code
        except (OSError, sqlite3.OperationalError) as error:
            now = type(error).__name__
        if now != trouble:
            show([{"request": None, "result": "trouble" if now else "recovered", "code": now}])
        trouble = now
        wait(every)


def mock_review(folder):
    """Stands in for a reviewer, for made-up analyses only. It judges nothing."""
    folder = pathlib.Path(folder).expanduser()
    for path in sorted((folder / "outbox").glob("*.json")):
        asked = json.loads(path.read_text(encoding="utf-8"))
        if asked["packet"]["analysis"]["synthetic"]:
            form = asked["answer_form"]
            form["simulated"] = True
            form["review"].update(decision="approved", notes="모의 답이다. 아무도 검수하지 않았다.")
            write(folder / "inbox" / f"{path.stem}.part", folder / "inbox" / path.name, form)


def demo():
    """One round trip on made-up data, each step in its own process, in a folder that is then removed."""
    with tempfile.TemporaryDirectory() as base:
        store = Archive(pathlib.Path(base) / "archive.db")
        key = store.add("https://youtu.be/SYNTH-demo2")["id"]
        store.begin(key)
        analyze.run(store, analyze.Mock(), key)

        def step(*command):
            subprocess.run([sys.executable, __file__, "--store", str(store.path), "--folder", f"{base}/exchange", *command], check=True)
        print("검수 전:", store.get(key)["state"], flush=True)
        step("send", key)
        step("mock-review")
        time.sleep(SETTLE + 0.1)
        step("sync")
        step("status")
        view = store.get(key)
        print("검수 후:", view["state"], "/", view["analysis"]["review"]["reviewer"])
        print("합성 자료와 모의 검수로만 확인했습니다. 실제 GPT와 Drive는 연결하지 않았습니다.")


def main():
    top = argparse.ArgumentParser(description=__doc__)
    top.add_argument("--store", default="~/.video-knowledge-archive/archive.db")
    top.add_argument("--folder", default="~/.video-knowledge-archive/exchange")
    top.add_argument("--shared", help="folder with an inbox and an outbox that another program syncs; what is copied there leaves this computer")
    steps = top.add_subparsers(dest="step", required=True)
    steps.add_parser("send", help="ask for a review of one video").add_argument("video")
    steps.add_parser("sync", help="take in answers and end old requests")
    steps.add_parser("watch", help="sync again and again until stopped").add_argument("--every", type=int, default=60, help="seconds")
    steps.add_parser("status", help="list all requests")
    steps.add_parser("mock-review", help="answer requests about made-up videos, for testing")
    steps.add_parser("demo", help="one complete round trip on made-up data")
    args = top.parse_args()
    if args.step == "demo":
        return demo()
    if args.step == "mock-review":
        return mock_review(args.folder)
    box = Exchange(args.folder, Archive(args.store), shared=args.shared)
    try:
        if args.step == "watch":
            with contextlib.suppress(KeyboardInterrupt):
                watch(box, max(args.every, 1))
        elif args.step == "send":
            show([box.send(args.video)])
            if box.shared:
                box.carry()
        else:
            show(box.turn() if args.step == "sync" else box.status())
    except Bad as bad:
        sys.exit(f"거부: {bad.code}")


if __name__ == "__main__":
    main()
