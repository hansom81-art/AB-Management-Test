"""Turns delivered batches of extracted calls into what the screen may show. See docs/call-log.md.

The result depends only on the files in the folder, so delivering a file twice or in
another order changes nothing. Problems are reported as codes, never with content.
"""
import datetime
import json
import re
import unicodedata

SEOUL = datetime.timezone(datetime.timedelta(hours=9))
LONGEST, MOST = 500, 50
HIDDEN = ("personal", "unsure")
CALL = {"ref", "revision", "kind", "started_at", "company", "contact", "summary",
        "decisions", "requests", "followups", "schedules"}
ITEM = {"text", "scope", "sensitive"}
TASK = ITEM | {"state", "due"}
# A visit, a meeting, works. `was`: the day it was on before, when the call moved it.
PLAN = TASK | {"time", "end", "place", "who", "was"}
# A second line of defence only: names, illnesses and the like cannot be found by pattern.
SENSITIVE = re.compile(
    r"(?<!\d)01[016-9][-. ]?\d{3,4}[-. ]?\d{4}(?!\d)"      # mobile number
    r"|\+82[-. ]?\d"
    r"|(?<!\d)0\d{1,2}[-. )]+\d{3,4}[-. ]\d{4}(?!\d)"      # landline
    r"|(?<!\d)\d{6}[- ]?[1-8]\d{6}(?!\d)"                  # resident registration number
    r"|(?<!\d)\d{4}[- ]?\d{4}[- ]?\d{4}[- ]?\d{4}(?!\d)"   # card
    r"|[\w.+-]+@[\w-]+\.\w"
    r"|(?:환자|등록|차트|병록)\s*번호\D{0,3}\d")


class Bad(Exception):
    """Carries a code only, so that content can never reach the screen through an error."""


def need(ok, code="field"):
    if not ok:
        raise Bad(code)


def sensitive(text):
    return bool(SENSITIVE.search(unicodedata.normalize("NFKC", text)))


def moment(value):
    try:
        at = datetime.datetime.fromisoformat(value)
        need(at.tzinfo, "time")
        return at.astimezone(SEOUL).isoformat(timespec="seconds")
    except (TypeError, ValueError, OverflowError):
        raise Bad("time") from None


def line(value):
    need(value is None or type(value) is str and len(value) <= LONGEST)
    return value and value.strip() or None


def read_due(due):
    if due is None:
        return None
    need(type(due) is dict and due.keys() <= {"status", "date", "said"}, "due")
    need(due.get("status") in ("confirmed", "tentative"), "due")
    day, said = due.get("date"), line(due.get("said"))
    if day is not None:
        try:
            need(type(day) is str and datetime.date.fromisoformat(day).isoformat() == day, "due")
        except ValueError:
            raise Bad("due") from None
    # A confirmed date must be a date; an unconfirmed one needs at least the words that were said.
    need(day or due["status"] == "tentative" and said, "due")
    return {"status": due["status"], "date": day, "said": said}


def read_plan(item):
    """The fields that only a schedule has."""
    for name in ("time", "end"):
        need(item.get(name) is None or type(item[name]) is str and re.fullmatch(r"([01]\d|2[0-3]):[0-5]\d", item[name]), "due")
    was = read_due({"status": "confirmed", "date": item["was"]})["date"] if item.get("was") else None
    return {"time": item.get("time"), "end": item.get("end"), "was": was, "place": line(item.get("place")), "who": line(item.get("who"))}


def read_item(item, kind, extra=()):
    """The item as shown, or None when it must be withheld."""
    need(type(item) is dict and item.keys() <= ITEM | set(extra))
    text = line(item.get("text"))
    need(text and type(item.get("sensitive", False)) is bool)
    made = {"text": text}
    if "state" in extra:
        need(item.get("state") in (("plan", "done", "off") if "was" in extra else ("open", "done", "moved")))
        made.update(state=item["state"], due=read_due(item.get("due")))
    if "by" in extra:
        need(item.get("by") in ("us", "them"))
        made["by"] = item["by"]
    if "owner" in extra:
        made["owner"] = line(item.get("owner"))
    if "was" in extra:
        made.update(read_plan(item))
    # In a mixed call an unmarked item is not assumed to be about work.
    scope = item.get("scope", "business" if kind == "business" else None)
    words = (text, made.get("owner"), made.get("place"), made.get("who"), (made.get("due") or {}).get("said"))
    if scope != "business" or item.get("sensitive") or any(sensitive(w) for w in words if w):
        return None
    return made


def read_call(call):
    """One delivered call, reduced to what may be shown."""
    kind, ref = call.get("kind"), call["ref"]
    need(kind in ("business", "mixed", *HIDDEN))
    if kind == "personal":
        return {"ref": ref, "kind": kind}
    held = {"ref": ref, "kind": "unsure", "at": moment(call.get("started_at"))}
    if kind == "unsure":
        return held
    need(call.keys() <= CALL)
    made = {**held, "kind": kind, "withheld": 0}

    def keep(value):
        made["withheld"] += value is None
        return value is not None

    for name in ("company", "contact"):
        made[name] = line(call.get(name))
        if made[name] and sensitive(made[name]):
            made[name] = None
            made["withheld"] += 1
    made["summary"] = None
    if call.get("summary") is not None:
        item = read_item(call["summary"], kind)
        made["summary"] = item["text"] if keep(item) else None
    for name, extra in (("decisions", ()), ("requests", TASK | {"by"}), ("followups", TASK | {"owner"}), ("schedules", PLAN)):
        items = call.get(name, [])
        need(type(items) is list and len(items) <= MOST)
        made[name] = [i for i in (read_item(i, kind, extra) for i in items) if keep(i)]
    made["decisions"] = [d["text"] for d in made["decisions"]]
    # Nothing about work is left, so a person has to decide what this call was.
    return made if any(made[n] for n in ("summary", "decisions", "requests", "followups", "schedules")) else held


def read_batch(path):
    batch = json.loads(path.read_text(encoding="utf-8"))
    need(type(batch) is dict and batch.get("schema") == "call-batch/1" and type(batch.get("calls")) is list)
    need(batch.get("synthetic") is True)  # This prototype refuses real data.
    return moment(batch.get("generated_at")), batch["calls"]


def build(folder, personal=None):
    """personal: a set that gets the refs of personal calls. They are never part of the answer, which goes to a screen."""
    kept, problems, failed, data_at = {}, [], 0, None
    for path in sorted(folder.glob("*.json")):
        try:
            at, delivered = read_batch(path)
        except (Bad, ValueError, OSError, RecursionError):
            failed += 1
            continue
        data_at = max(filter(None, (data_at, at)))
        for call in delivered:
            ref = revision = None
            try:
                need(type(call) is dict, "format")
                name = call.get("ref")
                # File names of recordings often hold a phone number or a name.
                need(type(name) is str and re.fullmatch(r"[A-Za-z0-9_-]{4,64}", name) and not sensitive(name), "ref")
                ref = name
                need(type(call.get("revision")) is int and call["revision"] > 0)
                revision = call["revision"]
                made = read_call(call)
            except Bad as error:
                problems.append((ref, revision, str(error)))
                continue
            if call["kind"] in HIDDEN and call.keys() - {"ref", "revision", "kind", "started_at"}:
                problems.append((None, None, "private"))
            before = kept.get(ref)
            if before and before[0] == revision and before[1] != made:
                hides = [m["kind"] in HIDDEN for m in (before[1], made)]
                if hides == [False, False]:
                    problems.append((ref, revision, "conflict"))
                # Of two answers for the same revision, the one that shows less wins.
                if made["kind"] == "personal" or hides == [False, True]:
                    kept[ref] = (revision, made)
            elif not before or before[0] < revision:
                kept[ref] = (revision, made)

    def current(problem):
        """Drops problems that a later good revision has solved, or that belong to a personal call."""
        ref, revision, _ = problem
        have = kept.get(ref)
        return not have or have[1]["kind"] != "personal" and (revision is None or have[0] <= revision)

    problems = [p for p in problems if current(p)]
    broken = {(ref, code != "conflict") for ref, _, code in problems}
    shown = [m for _, m in kept.values()]
    if personal is not None:
        personal.update(m["ref"] for m in shown if m["kind"] == "personal")
    return {
        "schema": "call-view/1", "synthetic": True, "data_at": data_at, "failed_batches": failed,
        "problems": [{"ref": ref, "code": code} for ref, _, code in problems],
        "held": [{"ref": m["ref"], "at": m["at"]} for m in shown if m["kind"] == "unsure"],
        "calls": sorted(({**m, "revision": n, "outdated": (m["ref"], True) in broken} for n, m in kept.values() if m["kind"] not in HIDDEN),
                        key=lambda m: m["at"], reverse=True),
    }
