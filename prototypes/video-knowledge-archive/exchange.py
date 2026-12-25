#!/usr/bin/env python3
"""Trades review requests and answers with another program through files. See docs/video-exchange.md.

It uses no network. Whoever can write into the inbox can answer, so an answer never proves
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
from archive import Archive, Bad, check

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


class Exchange:
    def __init__(self, folder, store, clock=time.time):
        folder = pathlib.Path(folder).expanduser().resolve()
        # This repository is public; what someone watches must not be able to land in a checkout.
        if any((p / ".git").exists() for p in (folder, *folder.parents)):
            raise PermissionError("the exchange folder may not be inside a git repository")
        self.folder, self.store, self.clock = folder, store, clock
        for path in (folder, *(folder / n for n in ("outbox", "inbox", "spool", "done", "refused"))):
            path.mkdir(mode=0o700, parents=True, exist_ok=True)
            path.chmod(0o700)
        (folder / "state.db").touch(mode=0o600)
        with self.db() as db:
            db.execute(TABLE)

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
            row = db.execute("SELECT * FROM analyses WHERE video = ? ORDER BY n DESC", (video,)).fetchone()
        return row and {"hash": row["hash"], "body": json.loads(row["body"]),
                        "review": json.loads(row["review"]) if row["review"] else None}

    # Asking

    def send(self, video):
        if not self.store.get(video)["url"]:
            raise Bad("no_url")
        last = self.latest(video)
        if not last:
            raise Bad("no_analysis")
        if last["review"]:
            raise Bad("already_reviewed")
        if not all(any(p["content"]["basis"].values()) for p in last["body"]["parts"]):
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
                body = read(path, info.st_size)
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
        mark = hashlib.sha256(json.dumps(body, ensure_ascii=False, sort_keys=True).encode()).hexdigest()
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
    steps = top.add_subparsers(dest="step", required=True)
    steps.add_parser("send", help="ask for a review of one video").add_argument("video")
    steps.add_parser("sync", help="take in answers and end old requests")
    steps.add_parser("status", help="list all requests")
    steps.add_parser("mock-review", help="answer requests about made-up videos, for testing")
    steps.add_parser("demo", help="one complete round trip on made-up data")
    args = top.parse_args()
    if args.step == "demo":
        return demo()
    if args.step == "mock-review":
        return mock_review(args.folder)
    box = Exchange(args.folder, Archive(args.store))
    try:
        found = [box.send(args.video)] if args.step == "send" else getattr(box, args.step)()
    except Bad as bad:
        sys.exit(f"거부: {bad.code}")
    for item in found:
        print(json.dumps(item, ensure_ascii=False))


if __name__ == "__main__":
    main()
