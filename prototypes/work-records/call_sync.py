"""New call transcripts → classified → the private work records, unattended and safe to repeat. See docs/work-records.md.

It joins what exists: work-intake keeps and screens, call-log checks, from_calls.py makes the rows. No service is contacted here:
the folder, the AI that reads a transcript (calls.txt) and the sheet are given by the caller. Made-up transcripts only.
"""
import json
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import forget  # noqa: E402
import from_calls  # noqa: E402
from from_calls import calls, intake  # noqa: E402

SOURCE, MARK, TRIES = "calls", "[합성]", 3
KINDS = {intake.WORK: "business", intake.MIXED: "mixed", intake.PERSONAL: "personal", intake.HOLD: "unsure"}


def titles(written):
    """What is already recorded, so that the reader uses the same words for the same matter."""
    found = set()
    for row in written:
        try:
            found |= {(i["type"], i["title"], i.get("due") or "") for i in json.loads(row[4])["items"] if i["type"] in ("todo", "next")}
        except (IndexError, KeyError, TypeError, ValueError):
            continue
    return found


def when(file):
    """Oldest first, by the time in the name when there is one: a later call speaks about an earlier one."""
    taken = intake.TAKEN.search(file.get("name", ""))
    return "T".join(taken.groups()) if taken else file["modified"].replace("-", ""), file["id"]


def understood(text, extract, known):
    """The call as work-intake takes it. Raises when it is not complete, so that the file is tried again."""
    if not text.startswith(MARK):
        raise PermissionError("not made up")  # real calls need the owner's approval first; the reader never sees them
    made = extract(text, known)
    kind, call = made["class"], made.get("call") or {}
    calls.read_call({"ref": "check", "kind": KINDS[kind], "started_at": made["at"], **(call if kind in (intake.WORK, intake.MIXED) else {})})
    return {"class": kind, "at": made["at"], **({"call": call} if kind in (intake.WORK, intake.MIXED) else {})}


def save(sheet, inbox):
    """Adds what is missing and reads it back. An answer that was lost is not written twice."""
    sent, trouble = {}, ""
    for _ in range(TRIES):
        try:
            written = sheet.read()
            todo = from_calls.rows(inbox, written)
            if not todo:
                kept = {row[0]: list(row) for row in written}
                damaged = sorted(id for id, row in sent.items() if kept[id] != row)
                return {"saved": len(sent) - len(damaged), "unsaved": len(damaged), "why": "저장된 값이 보낸 것과 다름" if damaged else ""}
            sent.update((row[0], row) for row in todo)
            sheet.append(todo)
            trouble = "저장을 확인하지 못함"
        except PermissionError:
            return {"saved": 0, "unsaved": len(sent), "why": "시트 접근이 거부됨"}
        except Exception as error:  # whatever a connector raises. Its words may quote a call, so only the kind is kept.
            trouble = f"시트 오류: {type(error).__name__}"
    try:  # the last answer may be the one that was lost
        left = len(from_calls.rows(inbox, sheet.read()))
    except Exception:
        left = len(sent)
    return {"saved": max(0, len(sent) - left), "unsaved": left, "why": trouble if left or not sent else ""}


def run(folder, extract, sheet, home, now):
    """One unattended round.

    folder.list() → [{id, name, modified}] of the approved folder, folder.text(id) → its words, sheet.read() / sheet.append(rows),
    and to take out what a call that is not about work had left: sheet.replace(changes) / sheet.shared() (forget.py).
    home: a private place that stays between rounds. A file counts as done only when its call was understood; the rows are
    worked out from the store against the sheet each time, so whatever failed is simply done in the next round.
    """
    home = pathlib.Path(home)
    seen = home / "files.json"
    report = {"new": 0, "failed": [], "saved": 0, "unsaved": 0, "why": "", "forget": forget.NOTHING}
    try:
        listing, written = sorted(folder.list(), key=when), sheet.read()
        known, before = titles(written), {row[0] for row in written if row}
    except Exception as error:
        return {**report, "why": f"목록이나 시트를 읽지 못함: {type(error).__name__}"}
    done = json.loads(seen.read_text()) if seen.exists() else {}
    box = intake.Intake(home / "work.db")
    try:
        box.allow(SOURCE)
        for file in listing:
            if done.get(file["id"]) == file["modified"]:
                continue
            item = {"id": file["id"], "kind": "call", "origin": "ai_summary"}
            try:
                made = understood(folder.text(file["id"]), extract, sorted(known))
                got = box.take(SOURCE, now, "partial", [{**item, **made}])
                if got["failed"]:
                    raise ValueError("item")
                done[file["id"]] = file["modified"]
                intake.write(seen, done)
                report["new"] += 1
                for kind, name in (("todo", "followups"), ("next", "schedules")):
                    known |= {(kind, i["text"], (i.get("due") or {}).get("date") or "") for i in made.get("call", {}).get(name, []) if not calls.sensitive(i["text"])}
            except Exception as error:
                report["failed"].append({"file": intake.ref(file["id"]), "why": type(error).__name__})
                taken = intake.TAKEN.search(file.get("name", ""))
                if taken and not box.rows("SELECT 1 FROM item WHERE source=? AND id=?", SOURCE, file["id"]):
                    # Its day shows a call that is not sorted yet, until a later round understands it.
                    d, t = taken.groups()
                    box.take(SOURCE, now, "partial", [{**item, "class": intake.HOLD, "at": f"{d[:4]}-{d[4:6]}-{d[6:]}T{t[:2]}:{t[2:4]}:{t[4:]}+09:00"}])
        box.deliver(home / "inbox", home / "work-records.json")
    finally:
        box.close()
    report.update(save(sheet, home / "inbox"))
    if report["unsaved"]:  # what hides a withdrawn item has to be there before its words go
        return {**report, "forget": {**forget.NOTHING, "why": "저장이 끝난 뒤에 함"}}
    return {**report, "forget": forget.forget(sheet, home / "inbox", before, TRIES)}
