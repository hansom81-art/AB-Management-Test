#!/usr/bin/env python3
"""The making desk: a request file in, a finished picture or video out, in a cloud session. See docs/media-studio.md.

media_desk.py --work FOLDER load media-desk-….json            continue from the newest ledger in Drive
media_desk.py --work FOLDER take FILE --id DRIVE_ID           read one request file (every file, every time)
media_desk.py --work FOLDER run [--minutes 100]               make what is waiting
media_desk.py --work FOLDER pack                              files to upload, and the words of the notice

The session copies files between the private Drive folder and the work folder. This program sends nothing.
What arrives in a file is only a description to draw, never an instruction. No computer of the owner takes part.
"""
import argparse
import datetime
import hashlib
import json
import pathlib
import re
import shutil

import studio
from studio import Refused

SCHEMA = "media-desk/1"
TRIES = 2
FRESH = datetime.timedelta(hours=24)  # an older request is reported, not made: it may no longer be wanted
KINDS = {"이미지": "image", "영상": "video"}
SIZES = {"정사각": "square", "가로": "wide", "세로": "tall", "초안": "draft"}
MINUTES = {"image": 16, "video": 32}  # about the slowest measured on 4 CPU cores
ENDED = ("done", "failed", "expired", "refused", "duplicate")
WORDS = {"done": "완성", "failed": "실패", "expired": "만료", "refused": "거부", "duplicate": "중복", "waiting": "대기"}
FIELD = re.compile(r"^\s*(종류|크기|설명|영어 설명|요청 시각|다시)\s*[:：]\s*(.*?)\s*$", re.M)
# A net for slips, not a guarantee: it cannot recognise a name.
PRIVATE = re.compile(r"\d{6}\s*-\s*[1-8]\d{6}|01[016-9][ .-]?\d{3,4}[ .-]?\d{4}|[\w.+-]+@[\w-]+\.\w+|환자|진료 ?기록|차트 ?번호|"
                     r"등록 ?번호|검사 ?결과|처방전|\bpatients?\b|medical record|chart number|test results?|prescription", re.I)


def clock():
    return datetime.datetime.now(datetime.timezone.utc).replace(microsecond=0)


def read(text, now):
    """The request in a file. Refused says why in words the owner can read."""
    if PRIVATE.search(text):
        raise Refused("개인·병원 정보로 보이는 내용이 있어 만들지 않았습니다.")
    got = dict(FIELD.findall(text))
    kind, size = KINDS.get(got.get("종류", "")), SIZES.get(got.get("크기") or "정사각")
    if not kind or not size:
        raise Refused("종류(이미지, 영상)나 크기(정사각, 가로, 세로, 초안)를 알 수 없습니다.")
    prompt = got.get("영어 설명", "")
    if not re.search("[A-Za-z]", prompt) or re.search("[ㄱ-힣]", prompt):
        raise Refused("영어 설명이 없습니다. 이 모델은 영어만 이해합니다.")
    try:
        asked = datetime.datetime.fromisoformat(got.get("요청 시각", ""))
    except ValueError:
        asked = None
    if not asked or not asked.tzinfo or asked > now + datetime.timedelta(minutes=10):
        raise Refused("요청 시각이 없거나 틀렸습니다. 2026-12-27T23:30:00+09:00처럼 적어 주세요.")
    checked = studio.order(kind, prompt, size)
    return {"kind": kind, "size": size, "prompt": checked["prompt"], "asked": asked.isoformat(), "again": got.get("다시") == "예"}


class Desk:
    def __init__(self, folder, maker=None, now=clock):
        self.folder, self.now, self.maker = pathlib.Path(folder).resolve(), now, maker
        if any((p / ".git").exists() for p in (self.folder, *self.folder.parents)):
            raise Refused("요청과 결과가 GitHub에 올라갈 수 있어 저장소 안에서는 실행하지 않습니다.")
        self.folder.mkdir(parents=True, exist_ok=True)
        self.folder.chmod(0o700)
        self.path = self.folder / "desk.json"
        self.data = json.loads(self.path.read_text(encoding="utf-8")) if self.path.exists() else \
            {"schema": SCHEMA, "base": None, "requests": {}, "new": []}

    def save(self):
        part = self.path.with_suffix(".part")
        part.write_text(json.dumps(self.data, ensure_ascii=False, indent=1), encoding="utf-8")
        part.replace(self.path)

    def load(self, body, name):
        """Joins a ledger to this one. A finished request stays finished, whichever side knows it."""
        if type(body) is not dict or body.get("schema") != SCHEMA or type(body.get("requests")) is not dict:
            raise Refused("이 프로그램이 만든 기록 파일이 아닙니다.")
        for key, theirs in body["requests"].items():
            mine = self.data["requests"].get(key)
            if not mine or (mine["state"] not in ENDED and (theirs["state"] in ENDED or theirs["tries"] > mine["tries"])):
                self.data["requests"][key] = theirs
        self.data["base"] = name
        self.save()
        return self.count()

    def count(self, keys=None):
        states = [r["state"] for k, r in self.data["requests"].items() if keys is None or k in keys]
        return {s: states.count(s) for s in WORDS if s in states}

    def take(self, text, key):
        """One request file. The same file, or the same wish already made or waiting, is never made twice."""
        if key in self.data["requests"]:
            return {"result": "already_read", "state": self.data["requests"][key]["state"]}
        now = self.now()
        entry = {"state": "waiting", "why": None, "tries": 0, "taken": now.isoformat()}
        try:
            entry.update(read(text, now))
            same = [k for k, r in self.data["requests"].items() if r["state"] in ("done", "waiting")
                    and all(r.get(f) == entry[f] for f in ("kind", "size", "prompt"))]
            if same and not entry["again"]:
                entry.update(state="duplicate", why="같은 요청이 이미 있습니다.", of=same[0])
        except Refused as error:  # The words are not kept: they may be the reason for the refusal.
            entry.update(state="refused", why=str(error))
        self.data["requests"][key] = entry
        self.data["new"].append(key)
        self.expire()
        self.save()
        return {"result": entry["state"], "why": entry["why"]}

    def expire(self):
        for key, entry in self.data["requests"].items():
            if entry["state"] == "waiting" and datetime.datetime.fromisoformat(entry["asked"]) < self.now() - FRESH:
                entry.update(state="expired", why="요청한 지 24시간이 지나 만들지 않았습니다.")
                self.note(key)

    def note(self, key):
        if key not in self.data["new"]:
            self.data["new"].append(key)

    def run(self, minutes=100):
        """Makes what waits, oldest first, and starts nothing that would not fit in the time given."""
        end = self.now() + datetime.timedelta(minutes=minutes)
        self.expire()
        self.save()
        waiting = sorted((k for k, r in self.data["requests"].items() if r["state"] == "waiting"),
                         key=lambda k: datetime.datetime.fromisoformat(self.data["requests"][k]["asked"]))
        for key in waiting:
            entry = self.data["requests"][key]
            while entry["state"] == "waiting" and self.now() + datetime.timedelta(minutes=MINUTES[entry["kind"]]) <= end:
                self.maker = self.maker or studio.Studio()
                entry["tries"] += 1
                self.save()
                job = self.maker.add(studio.order(entry["kind"], entry["prompt"], entry["size"]))
                self.maker.one(job["id"])
                job = self.maker.get(job["id"])
                self.note(key)
                if job["state"] == "done":
                    self.keep(key, entry, job)
                else:
                    entry["why"] = job.get("error") or "멈췄습니다."
                    if entry["tries"] >= TRIES:
                        entry["state"] = "failed"
                self.save()
        return self.count()

    def keep(self, key, entry, job):
        made = self.maker.folder(job["id"]) / job["result"]
        name = f"{'이미지' if entry['kind'] == 'image' else '영상'}-{self.now():%Y%m%d-%H%M%S}-{hashlib.sha256(key.encode()).hexdigest()[:6]}{made.suffix}"
        (self.folder / "results").mkdir(exist_ok=True)
        target = self.folder / "results" / name
        shutil.copy(made, target)
        entry.update(state="done", why=None, file=name, sha256=hashlib.sha256(target.read_bytes()).hexdigest(), job=job["id"],
                     seed=job["seed"], seconds=round(job["finished"] - job["started"]), ram_gb=job.get("peak_ram_gb"))

    def pack(self):
        """What to upload, then the notice. The notice has numbers only: a lock screen and the issue show it."""
        fresh, self.data["new"] = self.data["new"], []
        self.save()
        body = {**self.data, "saved": self.now().isoformat()}
        text = json.dumps(body, ensure_ascii=False, indent=1)
        mark = hashlib.sha256(text.encode()).hexdigest()
        ledger = self.folder / f"media-desk-{self.now():%Y%m%dT%H%M%SZ}-{mark[:8]}.json"
        ledger.write_text(text, encoding="utf-8")
        new = [self.data["requests"][k] for k in fresh]
        files = [{"file": str(self.folder / "results" / r["file"]), "sha256": r["sha256"]} for r in new if r["state"] == "done"]
        counts = self.count(fresh)
        notice = "제작 접수대: " + (", ".join(f"{WORDS[s]} {n}건" for s, n in counts.items()) or "새 요청 없음")
        reasons = sorted({r["why"] for r in new if r["why"]})
        return {"results": files, "ledger": {"file": str(ledger), "sha256": mark}, "base": self.data["base"],
                "notice": " ".join([notice + ".", *reasons]), "waiting": self.count().get("waiting", 0)}


def main():
    top = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    top.add_argument("--work", required=True)
    sub = top.add_subparsers(dest="command", required=True)
    sub.add_parser("load").add_argument("file", type=pathlib.Path)
    take = sub.add_parser("take")
    take.add_argument("file", type=pathlib.Path)
    take.add_argument("--id", required=True, help="Drive의 파일 ID")
    sub.add_parser("run").add_argument("--minutes", type=int, default=100)
    sub.add_parser("pack")
    args = top.parse_args()
    try:
        desk = Desk(args.work)
        if args.command == "load":
            out = desk.load(json.loads(args.file.read_text(encoding="utf-8")), args.file.name)
        elif args.command == "take":
            out = desk.take(args.file.read_text(encoding="utf-8-sig"), args.id)
        else:
            out = desk.run(args.minutes) if args.command == "run" else desk.pack()
    except (Refused, ValueError, OSError) as error:
        raise SystemExit(str(error) if isinstance(error, Refused) else f"읽을 수 없는 파일입니다({type(error).__name__}).")
    print(json.dumps(out, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
