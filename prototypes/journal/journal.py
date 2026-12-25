#!/usr/bin/env python3
"""Prototype of a private conversation archive. Run it to see a demo on made-up data.

It never uses the network. It refuses to keep an archive inside a git repository,
so real conversations cannot end up in this public one. See docs/journal-archive.md.
"""
import datetime as dt
import hashlib
import json
import os
import pathlib
import re
import sqlite3
import tempfile
import time
import unicodedata
import zipfile

SCHEMA = """
CREATE TABLE access(source TEXT PRIMARY KEY, granted_at INTEGER, revoked_at INTEGER);
CREATE TABLE content(hash TEXT PRIMARY KEY, norm TEXT NOT NULL, text TEXT NOT NULL);
CREATE TABLE run(id INTEGER PRIMARY KEY, source TEXT, input_sha TEXT, taken_at INTEGER,
  scope TEXT CHECK(scope IN ('full','partial')),
  status TEXT CHECK(status IN ('running','done','incomplete','held','failed')),
  UNIQUE(source, input_sha, taken_at, scope));
CREATE TABLE failure(run INTEGER REFERENCES run(id), item TEXT, error TEXT);
CREATE TABLE message(id INTEGER PRIMARY KEY, source TEXT, conversation TEXT, message TEXT,
  author TEXT NOT NULL CHECK(author IN ('user','assistant')), created_at INTEGER, day TEXT,
  branch INTEGER, omitted INTEGER, last_seen INTEGER, purged INTEGER DEFAULT 0,
  UNIQUE(source, conversation, message));
CREATE TABLE version(message INTEGER REFERENCES message(id), hash TEXT REFERENCES content(hash),
  first_seen INTEGER, last_seen INTEGER, run INTEGER REFERENCES run(id), PRIMARY KEY(message, hash));
CREATE TABLE topic(name TEXT PRIMARY KEY, keywords TEXT);
CREATE TABLE mark(id INTEGER PRIMARY KEY, message INTEGER, hash TEXT, quote TEXT, reflection TEXT,
  label TEXT, at INTEGER);
CREATE TABLE inference(id INTEGER PRIMARY KEY, text TEXT, at INTEGER);
CREATE TABLE evidence(inference INTEGER, message INTEGER, hash TEXT, quote TEXT);
CREATE TABLE audit(id INTEGER PRIMARY KEY, at INTEGER, action TEXT, detail TEXT);
CREATE TRIGGER audit_no_update BEFORE UPDATE ON audit BEGIN SELECT RAISE(ABORT, 'append only'); END;
CREATE TRIGGER audit_no_delete BEFORE DELETE ON audit BEGIN SELECT RAISE(ABORT, 'append only'); END;
-- 'missing' is derived, never written: absent from a newer, completely read full export.
CREATE VIEW entry AS
  SELECT m.*, c.hash, c.norm, c.text, CASE
    WHEN m.last_seen < (SELECT max(taken_at) FROM run r
      WHERE r.source = m.source AND scope = 'full' AND status = 'done') THEN 'missing'
    WHEN m.branch THEN 'branch' ELSE 'active' END AS state
  FROM message m JOIN content c ON c.hash = (SELECT hash FROM version v
    WHERE v.message = m.id ORDER BY last_seen DESC, hash LIMIT 1);
"""
KST = dt.timezone(dt.timedelta(hours=9))
MAX_INPUT = 1 << 30  # bytes after unpacking
EXPORT_MEMBER = re.compile(r"(^|/)conversations[-_]?\d*\.json$")
INBOX_NAME = re.compile(r"(\d{8}-\d{4})-(full|partial).*\.(json|zip)$")
# A coarse net for scores and verdicts on the person. The user still reviews the wording.
VERDICT = re.compile(r"\d+\s*(점|%|퍼센트|/\s*\d+)|(당신|사용자|본인)[은는이가]?\s.*(사람|성격|성향|가치관|내면)"
                     r"|하나님의\s*뜻|순위")
BOOKS = """창세기 출애굽기 레위기 민수기 신명기 여호수아 사사기 룻기 사무엘상 사무엘하 열왕기상 열왕기하 역대상 역대하
에스라 느헤미야 에스더 욥기 시편 잠언 전도서 아가 이사야 예레미야애가 예레미야 에스겔 다니엘 호세아 요엘 아모스 오바댜
요나 미가 나훔 하박국 스바냐 학개 스가랴 말라기 마태복음 마가복음 누가복음 요한복음 사도행전 로마서 고린도전서 고린도후서
갈라디아서 에베소서 빌립보서 골로새서 데살로니가전서 데살로니가후서 디모데전서 디모데후서 디도서 빌레몬서 히브리서
야고보서 베드로전서 베드로후서 요한일서 요한이서 요한삼서 유다서 요한계시록""".split()
PASSAGE = re.compile(rf"({'|'.join(BOOKS)})\s*(\d+)\s*(?:(?:[:장편]\s*)(\d+)(?=\s*절|\D|$))?")


def sha(data):
    return hashlib.sha256(data.encode() if isinstance(data, str) else data).hexdigest()


def epoch(text):
    when = dt.datetime.fromisoformat(text)
    if when.tzinfo is None:
        raise ValueError("time zone missing")
    return int(when.timestamp())


def normal(text):
    return re.sub(r"[\s?!.,~…]+", " ", unicodedata.normalize("NFKC", text)).strip().casefold()


def read_conversations(raw):
    """Accept a JSON list, one conversation, or an export ZIP (read in memory, never extracted)."""
    if not raw.startswith(b"PK"):
        data = json.loads(raw)
        return data if isinstance(data, list) else [data]
    import io
    found = []
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        members = [i for i in z.infolist() if EXPORT_MEMBER.search(i.filename)]
        if not members or sum(i.file_size for i in members) > MAX_INPUT:
            raise ValueError("no conversations, or too large")
        for info in sorted(members, key=lambda i: i.filename):
            found += json.loads(z.read(info))
    return found


def parse_conversation(conv):
    """Return (rows, number of skipped nodes).

    'mapping' is the tree inside a ChatGPT export. OpenAI does not document it, so anything
    unexpected raises and the conversation is reported instead of being guessed at.
    """
    if "mapping" not in conv:
        return [{"id": str(m["id"]), "author": m["author"], "created_at": epoch(m["created_at"]),
                 "text": m["text"], "branch": 0, "omitted": 0} for m in conv["messages"]], 0
    nodes, path, at = conv["mapping"], set(), conv["current_node"]
    while at is not None:
        if at in path:
            raise ValueError("cycle")
        path.add(at)
        at = nodes[at]["parent"]
    rows, skipped = [], 0
    for key, node in nodes.items():
        msg = node["message"]
        if msg is None:
            continue
        content = msg["content"]
        if msg["author"]["role"] not in ("user", "assistant") \
                or content["content_type"] not in ("text", "multimodal_text"):
            skipped += 1
            continue
        parts = content["parts"]
        text = "\n".join(p for p in parts if isinstance(p, str))
        omitted = sum(not isinstance(p, str) for p in parts)
        if not text and not omitted:
            skipped += 1
            continue
        when = msg.get("create_time")
        rows.append({"id": msg["id"], "author": msg["author"]["role"], "text": text, "omitted": omitted,
                     "created_at": None if when is None else int(when), "branch": int(key not in path)})
    return rows, skipped


class Archive:
    def __init__(self, path):
        path = pathlib.Path(path).resolve()
        if any((p / ".git").exists() for p in path.parents):
            raise PermissionError("the archive may not be inside a git repository")
        path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        if path.parent.stat().st_mode & 0o077:
            raise PermissionError("the archive folder must be readable by its owner only (chmod 700)")
        os.close(os.open(path, os.O_CREAT | os.O_RDWR, 0o600))
        path.chmod(0o600)
        self.db = sqlite3.connect(path, isolation_level=None)
        self.db.row_factory = sqlite3.Row
        self.db.execute("PRAGMA secure_delete = ON")  # purged text must not survive in free pages
        if not self.db.execute("SELECT 1 FROM sqlite_master").fetchone():
            self.db.executescript("BEGIN;" + SCHEMA + "COMMIT;")

    def close(self):
        self.db.close()

    def rows(self, sql, *args):
        return [dict(r) for r in self.db.execute(sql, args)]

    def log(self, action, **detail):
        """Audit entries hold ids, counts and error types. Never conversation text."""
        self.db.execute("INSERT INTO audit(at, action, detail) VALUES(?,?,?)",
                        (int(time.time()), action, json.dumps(detail)))

    def audit(self):
        return self.rows("SELECT * FROM audit ORDER BY id")

    # --- access
    def grant(self, source):
        self.db.execute("INSERT OR REPLACE INTO access VALUES(?,?,NULL)", (source, int(time.time())))
        self.log("grant", source=source)

    def revoke(self, source):
        self.db.execute("UPDATE access SET revoked_at=? WHERE source=?", (int(time.time()), source))
        self.log("revoke", source=source)

    # --- collection
    def ingest(self, source, path, taken_at, scope):
        """Read one file. 'full' claims to hold every conversation as of taken_at."""
        if not self.rows("SELECT 1 FROM access WHERE source=? AND revoked_at IS NULL", source):
            self.log("ingest-denied", source=source)
            raise PermissionError(f"no permission for source {source}")
        raw = pathlib.Path(path).read_bytes()
        key = (source, sha(raw), taken_at, scope)
        self.db.execute("INSERT OR IGNORE INTO run(source, input_sha, taken_at, scope, status) "
                        "VALUES(?,?,?,?,'running')", key)
        run = self.rows("SELECT id, status FROM run WHERE source=? AND input_sha=? AND taken_at=? AND scope=?",
                        *key)[0]
        if run["status"] == "done":
            return {"run": run["id"], "status": "already"}
        run = run["id"]
        got = {"run": run, "added": 0, "changed": 0, "skipped": 0, "failed": 0}
        self.db.execute("BEGIN IMMEDIATE")
        try:
            self.db.execute("DELETE FROM failure WHERE run=?", (run,))
            for n, conv in enumerate(read_conversations(raw)):
                self._conversation(run, source, taken_at, n, conv, got)
            hide = self.rows("SELECT count(*) n FROM entry WHERE source=? AND state!='missing' AND last_seen<?",
                             source, taken_at)[0]["n"] if scope == "full" else 0
            total = self.rows("SELECT count(*) n FROM entry WHERE source=? AND state!='missing'", source)[0]["n"]
            got["status"] = "incomplete" if got["failed"] else "done"
            if got["status"] == "done" and hide >= 10 and hide > total * 0.2:
                got.update(status="held", would_hide=hide)
            self.db.execute("UPDATE run SET status=? WHERE id=?", (got["status"], run))
            self.log("ingest", source=source, **got)
            self.db.execute("COMMIT")
        except Exception as error:
            self.db.execute("ROLLBACK")
            got = {"run": run, "status": "failed", "error": type(error).__name__}
            self.db.execute("UPDATE run SET status='failed' WHERE id=?", (run,))
            self.log("ingest", source=source, **got)
        return got

    def _conversation(self, run, source, seen, n, conv, got):
        before = dict(got)
        self.db.execute("SAVEPOINT conversation")
        try:
            cid = conv.get("conversation_id") or conv["id"]
            rows, skipped = parse_conversation(conv)
            for row in rows:
                self._message(run, source, cid, seen, row, got)
            got["skipped"] += skipped
        except Exception as error:
            self.db.execute("ROLLBACK TO conversation")
            got.update(before, failed=before["failed"] + 1)
            self.db.execute("INSERT INTO failure VALUES(?,?,?)", (run, f"#{n}", type(error).__name__))
        self.db.execute("RELEASE conversation")

    def _message(self, run, source, cid, seen, row, got):
        when, text = row["created_at"], row["text"]
        day = when and dt.datetime.fromtimestamp(when, KST).date().isoformat()
        new = self.db.execute(
            "INSERT OR IGNORE INTO message(source, conversation, message, author, created_at, day, last_seen) "
            "VALUES(?,?,?,?,?,?,?)", (source, cid, row["id"], row["author"], when, day, seen)).rowcount
        # INSERT OR IGNORE also swallows a bad author, so the row is looked up strictly.
        old = self.rows("SELECT id, purged, last_seen FROM message WHERE source=? AND conversation=? AND message=?",
                        source, cid, row["id"])[0]
        if old["purged"]:
            return
        digest = sha(text)
        self.db.execute("INSERT OR IGNORE INTO content VALUES(?,?,?)", (digest, normal(text), text))
        fresh = not self.rows("SELECT 1 FROM version WHERE message=? AND hash=?", old["id"], digest)
        self.db.execute("INSERT INTO version VALUES(?,?,?,?,?) ON CONFLICT DO UPDATE SET "
                        "first_seen=min(first_seen, excluded.first_seen), last_seen=max(last_seen, excluded.last_seen)",
                        (old["id"], digest, seen, seen, run))
        if new or seen >= old["last_seen"]:
            self.db.execute("UPDATE message SET last_seen=?, branch=?, omitted=? WHERE id=?",
                            (seen, row["branch"], row["omitted"], old["id"]))
        got["added"] += new
        got["changed"] += int(fresh and not new)

    def confirm(self, run):
        """The user accepts that a held full export hides many messages."""
        if not self.db.execute("UPDATE run SET status='done' WHERE id=? AND status='held'", (run,)).rowcount:
            raise ValueError("this run is not held")
        self.log("confirm", run=run)

    def scan(self, source, folder):
        """Read every YYYYMMDD-HHMM-full|partial*.json|zip (Korean time) in a private folder."""
        results = []
        for path in sorted(pathlib.Path(folder).iterdir()):
            name = INBOX_NAME.match(path.name)
            if not name:
                results.append({"file": path.name, "status": "ignored"})
                continue
            taken = dt.datetime.strptime(name[1], "%Y%m%d-%H%M").replace(tzinfo=KST)
            results.append({"file": path.name, **self.ingest(source, path, int(taken.timestamp()), name[2])})
        return results

    def failures(self):
        """Runs that still need a retry. A good file for the same moment settles a broken one."""
        return self.rows("SELECT r.id run, r.source, r.status, f.item, f.error FROM run r "
                         "LEFT JOIN failure f ON f.run=r.id WHERE r.status NOT IN ('done','held') AND NOT EXISTS("
                         "SELECT 1 FROM run d WHERE d.source=r.source AND d.taken_at=r.taken_at "
                         "AND d.scope=r.scope AND d.status='done')")

    # --- facts: computed from the originals each time, never stored
    def timeline(self, start="", end="9999", history=False):
        """One line per day, author and text. history=True adds edited-out and deleted messages."""
        lines = {}
        for r in self.rows("SELECT * FROM entry WHERE coalesce(day,'') BETWEEN ? AND ? "
                           "AND (? OR state='active') ORDER BY day, created_at, id", start, end, history):
            line = lines.setdefault((r["day"], r["author"], r["hash"], r["state"]), {
                **{k: r[k] for k in ("day", "author", "text", "state", "omitted")}, "refs": []})
            line["refs"].append({"id": r["id"], "ref": f"{r['source']}/{r['conversation']}/{r['message']}"})
        return list(lines.values())

    def repeats(self):
        """The same question on different days, ignoring spacing and punctuation."""
        groups = {}
        for r in self.rows("SELECT * FROM entry WHERE state='active' AND author='user' AND norm!='' "
                           "AND day IS NOT NULL ORDER BY day, id"):
            g = groups.setdefault(r["norm"], {"kind": "fact", "text": r["text"], "days": [], "evidence": []})
            g["evidence"].append(r["id"])
            if r["day"] not in g["days"]:
                g["days"].append(r["day"])
        return sorted((g for g in groups.values() if len(g["days"]) > 1), key=lambda g: -len(g["days"]))

    def passages(self):
        """Bible chapters the user named, with every day. Only full book names are recognised."""
        groups = {}
        for r in self.rows("SELECT * FROM entry WHERE state='active' AND author='user' AND day IS NOT NULL "
                           "ORDER BY day, id"):
            for book, chapter, verse in PASSAGE.findall(r["text"]):
                name = f"{book} {chapter}"
                g = groups.setdefault(name, {"kind": "fact", "passage": name, "cited": [], "days": [], "evidence": []})
                for key, value in (("cited", f"{name}:{verse}" if verse else name), ("days", r["day"]),
                                   ("evidence", r["id"])):
                    if value not in g[key]:
                        g[key].append(value)
        return sorted(groups.values(), key=lambda g: -len(g["days"]))

    def view(self):
        """Everything a read-only screen needs, as plain JSON."""
        return {"timeline": self.timeline(), "repeats": self.repeats(), "passages": self.passages(),
                "marks": self.marks(), "inferences": self.inferences()}

    def set_topic(self, name, keywords):
        self.db.execute("INSERT OR REPLACE INTO topic VALUES(?,?)", (name, json.dumps(keywords)))

    def topic(self, name, start, end):
        words = [normal(w) for w in json.loads(self.rows("SELECT * FROM topic WHERE name=?", name)[0]["keywords"])]
        hits = [r for r in self.timeline(start, end)
                if r["author"] == "user" and any(w in normal(r["text"]) for w in words)]
        return {"period": [start, end], "days": len({r["day"] for r in hits}), "messages": len(hits),
                "first": hits[0] if hits else None, "last": hits[-1] if hits else None,
                "evidence": [ref["id"] for r in hits for ref in r["refs"]]}

    def compare(self, name, before, after):
        return {"kind": "fact", "topic": name, "before": self.topic(name, *before), "after": self.topic(name, *after)}

    def trace(self, message):
        found = self.rows("SELECT id, source, conversation, message, author, created_at, purged "
                          "FROM message WHERE id=?", message)[0]
        found["versions"] = self.rows("SELECT v.hash, first_seen, v.last_seen, r.id run, r.input_sha FROM version v "
                                      "JOIN run r ON r.id=v.run WHERE v.message=? ORDER BY first_seen", message)
        return found

    # --- the user's own marks, and inferences offered by an AI
    def _quoted(self, message, quote):
        row = self.rows("SELECT hash, text FROM entry WHERE id=? AND state='active'", message)
        if not row or not quote or quote not in row[0]["text"]:
            raise ValueError("the quote is not in the original")
        return row[0]["hash"]

    def mark(self, message, quote, reflection, label=""):
        self.db.execute("INSERT INTO mark(message, hash, quote, reflection, label, at) VALUES(?,?,?,?,?,?)",
                        (message, self._quoted(message, quote), quote, reflection, label, int(time.time())))
        self.log("mark", message=message)

    def _with_state(self, sql):
        return self.rows(sql.replace("CHANGED", "NOT EXISTS(SELECT 1 FROM entry e WHERE e.id=x.message "
                                     "AND e.hash=x.hash AND e.state='active')"))

    def marks(self, label=None):
        """Labels such as '지칠 때' are the user's own. Nothing guesses the user's mood."""
        return [{**m, "source_changed": bool(m["source_changed"])}
                for m in self._with_state("SELECT x.*, CHANGED source_changed FROM mark x ORDER BY id")
                if label in (None, m["label"])]

    def add_inference(self, item):
        """Accept an AI statement only as an inference that quotes visible originals."""
        if set(item) != {"text", "evidence"} or not item["evidence"] or VERDICT.search(item["text"]):
            raise ValueError("an inference needs text and evidence only, without scores or verdicts on the person")
        proof = [(e["id"], self._quoted(e["id"], e["quote"]), e["quote"]) for e in item["evidence"]]
        self.db.execute("BEGIN")
        with self.db:
            new = self.db.execute("INSERT INTO inference(text, at) VALUES(?,?)",
                                  (item["text"], int(time.time()))).lastrowid
            self.db.executemany("INSERT INTO evidence VALUES(?,?,?,?)", [(new, *p) for p in proof])
            self.log("inference", id=new, evidence=len(proof))

    def inferences(self):
        proof = self._with_state("SELECT x.*, CHANGED changed FROM evidence x")
        return [{"kind": "inference", **i, "stale": any(e["changed"] for e in proof if e["inference"] == i["id"]),
                 "evidence": [{"id": e["message"], "quote": e["quote"]} for e in proof if e["inference"] == i["id"]]}
                for i in self.rows("SELECT * FROM inference ORDER BY id")]

    def purge(self, message):
        """Erase a message's text for good, with every mark and inference that quotes it.

        Its id stays so that a later export cannot bring it back.
        """
        self.db.execute("BEGIN")
        with self.db:
            self.db.execute("DELETE FROM version WHERE message=?", (message,))
            self.db.execute("DELETE FROM content WHERE hash NOT IN (SELECT hash FROM version)")
            self.db.execute("DELETE FROM mark WHERE message=?", (message,))
            self.db.execute("DELETE FROM inference WHERE id IN (SELECT inference FROM evidence WHERE message=?)",
                            (message,))
            self.db.execute("DELETE FROM evidence WHERE inference NOT IN (SELECT id FROM inference)")
            self.db.execute("UPDATE message SET purged=1 WHERE id=?", (message,))
            self.log("purge", message=message)


def demo():
    def msg(mid, author, when, text):
        return {"id": mid, "author": author, "created_at": when + "+09:00", "text": text}

    march = {"conversation_id": "s1", "messages": [
        msg("1", "user", "2026-03-02T08:00", "아침에 집중하려면 어떻게 할까?"),
        msg("2", "assistant", "2026-03-02T08:01", "가장 어려운 일을 먼저 해 보세요."),
        msg("3", "user", "2026-03-20T21:00", "산책을 자꾸 미룬다")]}
    may = {"conversation_id": "s2", "messages": [
        msg("1", "user", "2026-05-04T08:00", "아침에 집중하려면 어떻게 할까"),
        msg("2", "user", "2026-05-10T19:00", "산책 시간을 30분으로 늘릴까?"),
        msg("3", "user", "2026-05-11T19:00", "산책 코스를 바꾸고 싶다")]}
    with tempfile.TemporaryDirectory() as tmp:
        box = pathlib.Path(tmp, "inbox")
        box.mkdir()
        a = Archive(pathlib.Path(tmp, "private", "journal.db"))
        a.grant("synthetic")
        print("합성 데이터 시연입니다. 실제 대화가 아닙니다.\n\n1. 증분 수집")
        for name, data in (("20260401-0900-full.json", [march]), ("20260512-0900-partial.json", [may])):
            (box / name).write_text(json.dumps(data))
            for r in a.scan("synthetic", box):
                print(f"   {r['file']}: {r['status']}, 신규 {r.get('added', 0)}건")
        print("\n2. 날짜별 타임라인")
        for r in a.timeline():
            print(f"   {r['day']} {r['author']:<9} {r['text']}  <{r['refs'][0]['ref']}>")
        print("\n3. [사실] 다른 날 반복한 질문")
        for r in a.repeats():
            print(f"   {r['text']}  {', '.join(r['days'])}  근거 {r['evidence']}")
        a.set_topic("산책", ["산책"])
        c = a.compare("산책", ("2026-03-01", "2026-03-31"), ("2026-05-01", "2026-05-31"))
        print("\n4. [사실] 과거와 현재 비교: 산책")
        for label, p in (("3월", c["before"]), ("5월", c["after"])):
            print(f"   {label}: {p['days']}일, 마지막 기록 \"{p['last']['text']}\", 근거 {p['evidence']}")
        a.mark(3, "자꾸 미룬다", "왜 미뤘는지 적어 두자")
        m = a.marks()[0]
        print(f"\n5. 직접 표시한 문구: \"{m['quote']}\"  성찰: {m['reflection']}  근거 [{m['message']}]")
        # Hand-written here. In real use the text would come from the analysis program.
        a.add_inference({"text": "산책에 대한 질문이 '미룸'에서 '늘리기'로 옮겨 간 것으로 보인다",
                         "evidence": [{"id": 3, "quote": "미룬다"}, {"id": 5, "quote": "늘릴까"}]})
        i = a.inferences()[0]
        print(f"\n6. [추론] {i['text']}  근거 {[e['id'] for e in i['evidence']]}")
        a.close()


if __name__ == "__main__":
    demo()
