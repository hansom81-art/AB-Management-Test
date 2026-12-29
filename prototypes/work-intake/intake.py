#!/usr/bin/env python3
"""Prototype intake that joins approved work records from several AIs. Run it for a made-up demo.

It never uses the network and refuses to keep its store inside a git repository, so real
work records cannot end up in this public one. See docs/work-intake.md.
"""
import datetime as dt
import hashlib
import json
import os
import pathlib
import re
import sqlite3

KST = dt.timezone(dt.timedelta(hours=9))
# recording: a meeting or a note taken with a recorder. memo: spoken to an AI after a declaration.
KINDS = ("call", "photo", "conversation", "attempt", "result", "recording", "memo")
WORK, PERSONAL, MIXED, HOLD = "업무", "개인", "혼합", "보류"
# original: a file as taken, or text from an official export or transcript.
# transcript: speech turned into text by a machine, which can mishear.
# ai_summary: anything an AI wrote or retyped, even when it claims to quote.
ORIGINS = ("original", "transcript", "ai_summary")
FACTS = {"meeting": "일정", "todo": "할 일", "solution": "해결 방법", "price": "가격", "company": "업체",
         "contact": "담당자", "note": "메모"}
FACT_FIELDS = {"type", "text", "status", "said", "date", "time", "amount", "unit", "state"}
# Only a declaration at the very start counts. "업무 관련 음성이 아니야" does not match.
DECLARED = re.compile(r"\s*업무\s*(?:관련\s*)?(?:음성|메모|기록)\s*(?:이야|야|입니다|이에요|예요)[\s.,!]*")
DECLARED_END = re.compile(r"업무\s*(?:음성|메모|기록)\s*(?:끝|종료)")
CALL_ITEMS = ("decisions", "requests", "followups", "schedules")
CALL_FIELDS = {"company", "contact", "summary", *CALL_ITEMS}  # as in #64's call-batch/1
LINK_WINDOW = 24 * 3600  # seconds between two records of one topic
IMAGES = {".jpg", ".jpeg", ".png", ".heic", ".webp"}
TAKEN = re.compile(r"(?<!\d)(\d{8})_(\d{6})(?!\d)")  # 20260302_101500.jpg, Screenshot_20260302_101500_App.jpg
# A last net only. Names, faces and anything visible in a photo pass through it.
SENSITIVE = {
    "주민등록번호": re.compile(r"(?<!\d)\d{6}\s*-\s*[1-8]\d{6}(?!\d)"),
    "전화번호": re.compile(r"(?<!\d)01[016789][-.\s]?\d{3,4}[-.\s]?\d{4}(?!\d)"
                       r"|\+82[-.\s]?\d|(?<!\d)0\d{1,2}[-.\s)]+\d{3,4}[-.\s]\d{4}(?!\d)"),
    "카드번호": re.compile(r"(?<!\d)(?:\d{4}[- ]){3}\d{4}(?!\d)"),
    "이메일": re.compile(r"[\w.+-]+@[\w-]+\.\w+"),
    "비밀값": re.compile(r"(비밀번호|패스워드|password|api[ _-]?key|token|토큰)\s*[:=은는]|\b(sk|ghp|gho|xox[bp])[-_]\w{8,}", re.I),
    "환자 정보": re.compile(r"환자|진단명|병록|차트\s*번호|등록번호"),
}
SCHEMA = """
CREATE TABLE source(name TEXT PRIMARY KEY, allowed INTEGER NOT NULL, read_at INTEGER, full_at INTEGER);
CREATE TABLE item(source TEXT, id TEXT, kind TEXT, at INTEGER, origin TEXT, topic TEXT, refs TEXT,
  hash TEXT, text TEXT, call TEXT, facts TEXT, revision INTEGER, seen INTEGER, missing INTEGER DEFAULT 0, PRIMARY KEY(source, id));
-- Records that were not taken in. No text, hash or topic: which record and why, and when for a call.
CREATE TABLE held(source TEXT, id TEXT, reason TEXT, at INTEGER, revision INTEGER, seen INTEGER, PRIMARY KEY(source, id));
CREATE TABLE purged(source TEXT, id TEXT, PRIMARY KEY(source, id));
CREATE TABLE decided(a TEXT, b TEXT, same INTEGER, PRIMARY KEY(a, b));
"""


def epoch(text):
    when = dt.datetime.fromisoformat(text)
    if when.tzinfo is None:
        raise ValueError("time zone missing")
    return int(when.timestamp())


def iso(at):
    return at and dt.datetime.fromtimestamp(at, KST).isoformat()


def strings(value):
    """Every string inside a JSON value, so that nested call fields are screened too."""
    if isinstance(value, dict):
        return [s for k, v in value.items() for s in [k, *strings(v)]]
    if isinstance(value, list):
        return [s for v in value for s in strings(v)]
    return [value] if isinstance(value, str) else []


def ref(name):
    """An id for #64 that tells nothing about a file name and can never look like a phone number."""
    return "r-" + hashlib.sha256(name.encode()).hexdigest()[:24].translate(str.maketrans("0123456789", "ghijklmnop"))


def sensitive(item):
    text = "\n".join(strings([item[k] for k in ("id", "topic", "refs", "text", "call", "facts") if item.get(k)]))
    return [name for name, pattern in SENSITIVE.items() if pattern.search(text)]


def prune(call, mixed):
    """The parts of a call that may be stored, or None when nothing about work is left."""
    if not isinstance(call, dict) or call.keys() - CALL_FIELDS:
        raise ValueError("call")

    def keep(part):
        scope = part.get("scope", None if mixed else "business")
        return scope == "business" and part.get("sensitive", False) is False and not sensitive({"call": part})

    kept = {k: call[k] for k in ("company", "contact") if call.get(k) and not sensitive({"call": call[k]})}
    if call.get("summary") and keep(call["summary"]):
        kept["summary"] = call["summary"]
    kept.update({k: [p for p in call.get(k, []) if keep(p)] for k in CALL_ITEMS})
    return kept if any(kept.get(k) for k in ("summary", *CALL_ITEMS)) else None


def declared(text):
    """The work part of a spoken memo, or None when the speaker did not declare one."""
    start = DECLARED.match(text)
    return DECLARED_END.split(text[start.end():])[0].strip() or None if start else None


def resolve_day(said, at):
    """The date a spoken phrase names, counted from the Korean day of the recording, or None.

    A bare "금요일", "월말" or a date without a year can mean several days, so it is never guessed.
    """
    day = dt.datetime.fromtimestamp(at, KST).date()
    found = set()
    for word, days in {"어제": -1, "오늘": 0, "내일": 1, "모레": 2, "글피": 3}.items():
        if re.search(rf"(?<![가-힣]){word}", said):
            found.add(day + dt.timedelta(days))
    for count in re.findall(r"(?<!\d)(\d{1,3})\s*일\s*(?:뒤|후)", said):
        found.add(day + dt.timedelta(int(count)))
    for week, name in re.findall(r"(이번|다음)\s*주\s*([월화수목금토일])요일", said):
        found.add(day + dt.timedelta("월화수목금토일".index(name) - day.weekday() + 7 * (week == "다음")))
    for parts in re.findall(r"(\d{4})년\s*(\d{1,2})월\s*(\d{1,2})일", said):
        found.add(dt.date(*map(int, parts)))
    return found.pop().isoformat() if len(found) == 1 else None


def read_fact(fact, at):
    """One extracted detail. Anything incomplete or contradictory is shown as unconfirmed, never completed."""
    if fact.keys() - FACT_FIELDS or fact["type"] not in FACTS or fact["status"] not in ("confirmed", "tentative") \
            or not isinstance(fact["text"], str) or not fact["text"].strip():
        raise ValueError("fact")
    made = dict(fact)
    if made.get("date"):
        dt.date.fromisoformat(made["date"])
    if made.get("time"):
        dt.time.fromisoformat(made["time"])
    if made.get("said") and at:
        day = resolve_day(made["said"], at)
        if day and made.get("date") and made["date"] != day:
            made.update(date=None, status="tentative", conflict=True)
        elif day:
            made["date"] = day
    amount = made.get("amount")
    if amount is not None and (type(amount) not in (int, float) or amount < 0):
        raise ValueError("amount")
    if made["type"] == "meeting" and not made.get("date") \
            or made["type"] == "price" and (amount is None or not made.get("unit")):
        made["status"] = "tentative"
    return made


def scan_photos(folder):
    """Snapshot a folder that holds work photos only. Putting a file there is what marks it as work.

    A subfolder name is the topic. Files are read for their hash and never changed or copied.
    """
    folder, items = pathlib.Path(folder), []
    for path in sorted(folder.rglob("*")):
        if path.suffix.lower() not in IMAGES or path.is_symlink() or not path.is_file():
            continue
        name = path.relative_to(folder).as_posix()
        taken = TAKEN.search(path.name)
        at = None
        if taken:
            try:
                at = dt.datetime.strptime("".join(taken.groups()), "%Y%m%d%H%M%S").replace(tzinfo=KST).isoformat()
            except ValueError:
                pass
        items.append({"id": name, "kind": "photo", "class": WORK, "origin": "original", "at": at,
                      "topic": path.parent.name if path.parent != folder else None,
                      "sha256": hashlib.sha256(path.read_bytes()).hexdigest()})
    return items


class Intake:
    def __init__(self, path):
        path = pathlib.Path(path).resolve()
        if any((p / ".git").exists() for p in path.parents):
            raise PermissionError("the store may not be inside a git repository")
        path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        os.close(os.open(path, os.O_CREAT | os.O_RDWR, 0o600))
        path.chmod(0o600)
        self.db = sqlite3.connect(path, isolation_level=None)
        self.db.row_factory = sqlite3.Row
        self.db.execute("PRAGMA secure_delete = ON")
        if not self.rows("SELECT 1 FROM sqlite_master"):
            self.db.executescript(SCHEMA)

    def close(self):
        self.db.close()

    def rows(self, sql, *args):
        return [dict(r) for r in self.db.execute(sql, args)]

    def allow(self, source, allowed=True):
        self.db.execute("INSERT INTO source(name, allowed) VALUES(?,?) ON CONFLICT(name) "
                        "DO UPDATE SET allowed=excluded.allowed", (source, int(allowed)))

    def take(self, source, taken_at, scope, items):
        """Read one snapshot. 'full' claims to list everything the source holds at taken_at."""
        if scope not in ("full", "partial"):
            raise ValueError("scope")
        if not self.rows("SELECT 1 FROM source WHERE name=? AND allowed=1", source):
            raise PermissionError(f"source not approved: {source}")
        seen = epoch(taken_at)
        got = {"added": 0, "changed": 0, "same": 0, "held": 0, "older": 0, "failed": [], "removed": 0}
        self.db.execute("BEGIN IMMEDIATE")
        try:
            for n, item in enumerate(items):
                try:
                    got[self._item(source, seen, item)] += 1
                except (KeyError, TypeError, ValueError, AttributeError) as error:
                    got["failed"].append({"item": n, "error": type(error).__name__})
            if not got["failed"]:
                self.db.execute("UPDATE source SET read_at=max(coalesce(read_at, 0), ?) WHERE name=?", (seen, source))
            if scope == "full" and not got["failed"]:
                self._remove(source, seen, got)
            self.db.execute("COMMIT")
        except Exception:
            self.db.execute("ROLLBACK")
            raise
        return got

    def _item(self, source, seen, item):
        key = (source, item["id"])
        if not isinstance(item["id"], str) or not item["id"] or item["kind"] not in KINDS \
                or item["origin"] not in ORIGINS:
            raise ValueError("item")
        if self.rows("SELECT 1 FROM purged WHERE source=? AND id=?", *key):
            return "held"
        old = (self.rows("SELECT hash, revision, seen, missing FROM item WHERE source=? AND id=?", *key)
               + self.rows("SELECT NULL hash, revision, seen, 0 missing FROM held WHERE source=? AND id=?", *key))
        if old and old[0]["seen"] > seen:
            return "older"
        at = epoch(item["at"]) if item.get("at") else None
        kind = item.get("class", HOLD)
        call = item.get("call")
        if item["kind"] == "call":
            # The transcript stays where it is. Only the extracted parts are stored.
            if not at or item.get("text"):
                raise ValueError("call")
            if kind in (WORK, MIXED):
                call = prune(call, kind == MIXED)
                kind = WORK if call else HOLD
        elif call:
            raise ValueError("call")
        found = sensitive({**item, "call": None})
        revision = old[0]["revision"] if old else 0
        if kind != WORK or found:
            reason = "민감정보 의심: " + ", ".join(found) if found else kind if kind in (PERSONAL, MIXED) else HOLD
            # A record that is no longer plain work leaves the store, not just the screen.
            self.db.execute("DELETE FROM item WHERE source=? AND id=?", key)
            # The id itself may be what looks sensitive, for example a file name with a phone number.
            name = "sha256:" + hashlib.sha256(item["id"].encode()).hexdigest()[:16] if sensitive({"id": item["id"]}) \
                else item["id"]
            shown = at if item["kind"] == "call" and kind != PERSONAL else None
            self.db.execute("INSERT OR REPLACE INTO held VALUES(?,?,?,?,?,?)",
                            (source, name, reason, shown, revision + 1, seen))
            return "held"
        refs = item.get("refs") or []
        if not isinstance(refs, list) or not all(isinstance(r, str) for r in refs):
            raise ValueError("refs")
        text = item.get("text")
        if item["kind"] == "photo":
            digest, facts = item["sha256"], []
            if not re.fullmatch(r"[0-9a-f]{64}", digest):
                raise ValueError("sha256")
        else:
            if not (isinstance(text, str) and text.strip()) and not call:
                raise ValueError("empty")
            facts = [read_fact(f, at) for f in item.get("facts") or []]
            digest = hashlib.sha256(json.dumps([text, call, at, facts], ensure_ascii=False, sort_keys=True).encode()).hexdigest()
        self.db.execute("DELETE FROM held WHERE source=? AND id=?", key)
        if not old or old[0]["hash"] != digest:
            revision += 1
        self.db.execute("INSERT OR REPLACE INTO item VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,0)",
                        (*key, item["kind"], at, item["origin"], item.get("topic"), json.dumps(refs), digest, text,
                         json.dumps(call, ensure_ascii=False) if call else None,
                         json.dumps(facts, ensure_ascii=False), revision, seen))
        old = [o for o in old if o["hash"]]
        return "added" if not old or old[0]["missing"] else "same" if old[0]["hash"] == digest else "changed"

    def _remove(self, source, seen, got):
        newest = self.rows("SELECT full_at FROM source WHERE name=?", source)[0]["full_at"]
        if newest and newest > seen:
            return
        gone = self.rows("SELECT id FROM item WHERE source=? AND missing=0 AND seen<?", source, seen)
        total = self.rows("SELECT count(*) n FROM item WHERE source=? AND missing=0", source)[0]["n"]
        if len(gone) >= 5 and len(gone) > total * 0.2:
            got["removal_waiting"] = len(gone)  # more likely a broken listing than a clean-up
            return
        self.db.execute("UPDATE item SET missing=1 WHERE source=? AND seen<?", (source, seen))
        self.db.execute("DELETE FROM held WHERE source=? AND seen<?", (source, seen))
        self.db.execute("UPDATE source SET full_at=? WHERE name=?", (seen, source))
        got["removed"] = len(gone)

    def purge(self, source, id):
        """Forget one record for good, with every known copy of the same photo. Returns what was forgotten.

        The next snapshot does not bring these ids back. Files in the source are not touched.
        """
        copies = {(source, id)} | {(r["source"], r["id"]) for r in self.rows(
            "SELECT b.source, b.id FROM item a JOIN item b ON a.hash=b.hash AND b.kind='photo' "
            "WHERE a.kind='photo' AND a.source=? AND a.id=?", source, id)}
        for key in copies:
            self.db.execute("DELETE FROM item WHERE source=? AND id=?", key)
            self.db.execute("DELETE FROM held WHERE source=? AND id=?", key)
            name = ":".join(key)
            self.db.execute("DELETE FROM decided WHERE a=? OR b=?", (name, name))
            self.db.execute("INSERT OR IGNORE INTO purged VALUES(?,?)", key)
        return sorted(":".join(key) for key in copies)

    def decide(self, a, b, same):
        """The user's own answer to a waiting link."""
        self.db.execute("INSERT OR REPLACE INTO decided VALUES(?,?,?)", (*sorted((a, b)), int(same)))

    # --- joining
    def records(self):
        """One record per distinct content. The same photo from two places keeps both origins."""
        merged = {}
        for row in self.rows("SELECT i.* FROM item i JOIN source s ON s.name=i.source "
                             "WHERE missing=0 AND allowed=1 ORDER BY i.source, i.id"):
            name = f"{row['source']}:{row['id']}"
            # Equal text on two dates is two events. An equal photo is one photo.
            same = ("photo", row["hash"]) if row["kind"] == "photo" else (name,)
            if same not in merged:
                merged[same] = {"id": name, "kind": row["kind"], "at": row["at"], "origin": row["origin"],
                                "text": row["text"], "call": row["call"] and json.loads(row["call"]),
                                "facts": json.loads(row["facts"]), "revision": row["revision"], "topics": set(),
                                "refs": set(), "ids": []}
            record = merged[same]
            record["at"] = record["at"] or row["at"]
            record["ids"].append(name)
            record["refs"].update(json.loads(row["refs"]))
            if row["topic"]:
                record["topics"].add(row["topic"])
        return list(merged.values())

    def works(self):
        """{record: {work: basis}}. Every path can stand alone: no call is needed to belong to a work."""
        records, found = self.records(), {}
        answers = [(d["a"], d["b"], d["same"]) for d in self.rows("SELECT * FROM decided")]
        for record in records:
            ids = set(record["ids"])
            joined = {b if a in ids else a for a, b, same in answers if same and ids & {a, b}}
            apart = {b if a in ids else a for a, b, same in answers if not same and ids & {a, b}}
            works = {n.removeprefix("work:"): "사용자 확인" for n in joined if n.startswith("work:")}
            for topic in record["topics"]:
                works.setdefault(topic, "업무 ID")
            if not works:
                near = [r for r in records if r is not record and not apart & set(r["ids"])
                        and (record["refs"] | joined) & set(r["ids"]) or r["refs"] & ids and not apart & set(r["ids"])]
                works = {t: "출처 ID" for r in near for t in r["topics"]}
            found[record["id"]] = {w: b for w, b in works.items() if "work:" + w not in apart}
        return found

    def links(self):
        """Join each other record to the call it is about. Returns (sure, waiting)."""
        records = self.records()
        calls = [r for r in records if r["kind"] == "call"]
        answers = {(d["a"], d["b"]): d["same"] for d in self.rows("SELECT * FROM decided")}
        sure, waiting = [], []
        for n, one in enumerate(calls):
            for two in calls[n + 1:]:
                if abs(one["at"] - two["at"]) <= 60 and (one["id"], two["id"]) not in answers:
                    waiting.append({"id": one["id"], "candidates": [two["id"]], "reason": "같은 통화일 수 있음"})
        for record in (r for r in records if r["kind"] != "call"):
            def said(call):
                return {answers.get(tuple(sorted((a, b)))) for a in record["ids"] for b in call["ids"]} - {None}
            open_calls = [c for c in calls if said(c) != {0}]
            chosen = [c for c in open_calls if 1 in said(c)]
            basis = "사용자 확인"
            if not chosen:
                chosen = [c for c in open_calls if record["refs"] & set(c["ids"]) or c["refs"] & set(record["ids"])]
                basis = "출처 ID"
            if not chosen:
                near = [c for c in open_calls if record["at"] and c["at"] and abs(record["at"] - c["at"]) <= LINK_WINDOW]
                topical = [c for c in near if record["topics"] & c["topics"]]
                if len(topical) == 1:
                    chosen, basis = topical, "업무 주제와 시각"
                elif near:
                    # Time alone, or several equally good calls, is never enough.
                    waiting.append({"id": record["id"], "candidates": [c["id"] for c in topical or near],
                                    "reason": "후보가 여러 개" if len(topical) > 1 else "시각만 가까움"})
                    continue
            sure += [{"id": record["id"], "call": c["id"], "basis": basis} for c in chosen]
        return sure, waiting

    # --- handing over to #64
    def deliver(self, inbox, out):
        """Replace our one batch in #64's inbox and, outside that folder, the joined records.

        Rewriting the whole batch is what makes a removed record disappear from the app.
        """
        inbox, out = pathlib.Path(inbox).resolve(), pathlib.Path(out).resolve()
        if out.parent == inbox:
            raise ValueError("#64 would read the records file as a broken batch")
        records = {r["id"]: r for r in self.records()}
        calls = [{"ref": ref(r["id"]), "revision": r["revision"], "kind": "business", "started_at": iso(r["at"]),
                  **r["call"]} for r in records.values() if r["kind"] == "call"]
        calls += [{"ref": ref(f"{h['source']}:{h['id']}"), "revision": h["revision"], "kind": "unsure",
                   "started_at": iso(h["at"])} for h in self.rows(
                       "SELECT h.* FROM held h JOIN source s ON s.name=h.source WHERE allowed=1 AND at NOT NULL")]
        # A call that was delivered before and is personal now: only that, so that what was taken from it can be withdrawn.
        calls += [{"ref": ref(f"{h['source']}:{h['id']}"), "revision": h["revision"], "kind": "personal"} for h in self.rows(
            "SELECT h.* FROM held h JOIN source s ON s.name=h.source WHERE allowed=1 AND reason=? AND revision>1", PERSONAL)]
        # When the oldest call source was last read, not now: #64 warns about stale data by this time.
        read = self.rows("SELECT min(read_at) t FROM source s WHERE allowed=1 AND (EXISTS(SELECT 1 FROM item "
                         "WHERE source=s.name AND kind='call') OR EXISTS(SELECT 1 FROM held WHERE source=s.name "
                         "AND (at NOT NULL OR reason=? AND revision>1)))", PERSONAL)[0]["t"]
        # 'synthetic' is fixed: #64 refuses anything else, and this prototype has no real source.
        if read:
            write(inbox / "work-intake.json", {"schema": "call-batch/1", "synthetic": True,
                                               "generated_at": iso(read), "calls": calls})
        else:
            (inbox / "work-intake.json").unlink(missing_ok=True)
        (sure, waiting), works = self.links(), self.works()
        waiting += [{"id": name, "candidates": [], "reason": "업무를 알 수 없음"} for name in works
                    if not works[name] and name not in {w["id"] for w in waiting}]
        made = [{"ref": ref(name), "kind": r["kind"], "at": iso(r["at"]), "day": r["at"] and iso(r["at"])[:10],
                 "origin": r["origin"], "sources": sorted({i.split(":", 1)[0] for i in r["ids"]}),
                 "original_ids": r["ids"], "works": works[name], "text": r["text"], "facts": r["facts"],
                 "calls": {ref(s["call"]): s["basis"] for s in sure if s["id"] == name}}
                for name, r in records.items()]
        write(out, {"schema": "work-records/1", "synthetic": True,
                    "records": sorted(made, key=lambda m: (m["at"] is None, m["at"] or "", m["ref"])),
                    "waiting": [{"ref": ref(w["id"]), "candidates": [ref(c) for c in w["candidates"]],
                                 "reason": w["reason"]} for w in waiting]})


def pick(view, day=None, work=None, source=None, fact=None):
    """The app's three ways of looking, plus one kind of detail such as every price."""
    return [r for r in view["records"] if (not day or r["day"] == day) and (not work or work in r["works"])
            and (not source or source in r["sources"]) and (not fact or any(f["type"] == fact for f in r["facts"]))]


def write(path, value):
    """Readers see the old file or the new one, never half of it."""
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    part = path.with_name(path.name + ".part")
    part.unlink(missing_ok=True)
    with os.fdopen(os.open(part, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), "w", encoding="utf-8") as out:
        json.dump(value, out, ensure_ascii=False, indent=1)
    part.replace(path)


def demo():
    import tempfile
    with tempfile.TemporaryDirectory() as tmp:
        tmp = pathlib.Path(tmp)
        photo = tmp / "업무 사진" / "합성-펌프" / "20260302_101500.jpg"
        photo.parent.mkdir(parents=True)
        photo.write_bytes(b"made-up photo")
        box = Intake(tmp / "store" / "work.db")
        for source in ("photos", "chatgpt", "claude", "calls"):
            box.allow(source)
        now, base = "2026-03-02T18:00:00+09:00", {"class": WORK, "topic": "합성-펌프"}
        box.take("calls", now, "full", [
            {**base, "id": "t1", "kind": "call", "origin": "ai_summary", "at": "2026-03-02T09:30:00+09:00",
             "call": {"company": "합성설비", "summary": {"text": "펌프 소음 점검 일정 협의"}, "followups": [
                 {"text": "소음 사진 보내기", "state": "open", "owner": "담당 가",
                  "due": {"status": "confirmed", "date": "2026-03-03"}}]}}])
        photos = scan_photos(tmp / "업무 사진")
        box.take("photos", now, "full", photos)
        box.take("chatgpt", now, "partial", [
            {**base, "id": "g1", "kind": "photo", "origin": "original", "sha256": photos[0]["sha256"]},
            {**base, "id": "g2", "kind": "attempt", "origin": "ai_summary", "at": "2026-03-02T11:00:00+09:00",
             "text": "볼트를 다시 조였으나 소음이 남음", "refs": ["calls:t1"]}])
        box.take("claude", now, "partial", [
            {**base, "id": "c1", "kind": "result", "origin": "ai_summary", "at": "2026-03-02T15:00:00+09:00",
             "text": "받침 교체 뒤 소음이 사라짐"},
            {**base, "id": "c2", "kind": "conversation", "origin": "original", "class": PERSONAL, "text": "저녁 약속"},
            {**base, "id": "c3", "kind": "conversation", "origin": "original", "topic": None,
             "at": "2026-03-02T16:00:00+09:00", "text": "다른 장비 문의"}])
        spoken = "업무 관련 음성이야. 내일 오후 두 시에 합성설비 방문. 받침은 개당 삼만 원. 업무 음성 끝. 저녁은 뭐 먹지"
        box.take("claude", now, "partial", [
            {**base, "id": "v1", "kind": "memo", "origin": "transcript", "at": "2026-03-02T17:00:00+09:00",
             "text": declared(spoken), "facts": [
                 {"type": "meeting", "text": "합성설비 방문", "status": "confirmed", "said": "내일", "time": "14:00"},
                 {"type": "price", "text": "받침", "status": "confirmed", "amount": 30000, "unit": "원/개"}]}])
        box.deliver(tmp / "inbox", tmp / "work-records.json")
        for name in ("inbox/work-intake.json", "work-records.json"):
            print(f"--- {name}\n{(tmp / name).read_text(encoding='utf-8')}")
        print("--- 저장하지 않은 자료", box.rows("SELECT source, id, reason FROM held"))
        box.close()


if __name__ == "__main__":
    demo()
