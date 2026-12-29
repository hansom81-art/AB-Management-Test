"""Takes the words of a call that is not about work after all out of the rows that we wrote. See docs/work-records.md.

Only a row that carries our seal and still matches it is rewritten. Anything else, a row that a person changed included, is left and counted.
This changes the cells as they are now. The version history of the sheet and the shared schedule are out of reach here.
"""
import json
import secrets

import from_calls
from from_calls import AGAIN, CALL, FIX, holder, seal, squeeze

NOTHING = {"cleared": 0, "left": 0, "kept": 0, "waiting": 0, "shared": 0, "why": ""}
SHARED = ("기록 ID", "일정 ID", "동작", "경로", "기준 판", "제목", "상태")


def ours(row):
    """What the row says when it is exactly as we wrote it, else None."""
    try:
        id, day, how, _, text = row
        body = json.loads(text)
        return body if "seal" in holder(body) and seal(id, day, how, json.loads(text)) == text else None
    except (AttributeError, KeyError, TypeError, ValueError):
        return None


def base(day, item):
    return day, item["type"], squeeze(AGAIN.sub("", item["title"]))


def on_calendar(shared):
    """{(day, title): is it still shown because of us} from the rows of the shared schedule (docs/workspace/schedule.js)."""
    if not shared:
        return {}
    at = [shared[0].index(name) for name in SHARED]
    events, seen = {}, set()
    for row in shared[1:]:
        id, event, act, via, rev, title, state = (str(row[i]).strip() if i < len(row) else "" for i in at)
        now = events.get(event)
        if not event.startswith("rec-") or id in seen or rev != (str(now["rev"]) if now else ""):
            continue  # not from these records, or a row that the schedule does not take either
        seen.add(id)
        now = events.setdefault(event, {"rev": 0, "titles": set()})
        now.update(rev=now["rev"] + 1, live=act != "삭제" and state != "취소" and via == "업무자료")
        now["titles"].add(squeeze(title))
    out = {}
    for event, now in events.items():
        d = event[4:12]
        for title in now["titles"]:
            key = f"{d[:4]}-{d[4:6]}-{d[6:]}", title
            out[key] = out.get(key, False) or now["live"]
    return out


def plan(written, hidden, before, shared):
    """([(row number, as it is, as it has to be)], counts).

    hidden: refs of the calls that are personal or not sorted. before: IDs that were on the sheet when this round began.
    shared: rows of the shared schedule, or None when nobody can read it.
    """
    found = {"kept": 0, "waiting": 0, "shared": 0}
    touched, drops, texts = set(), {}, []  # what a person corrected; what we withdrew
    for row in written:
        try:
            id, day, how, _, text = row
            body = json.loads(text)
            if how == FIX:
                item = body["item"]
                kind, title = item["key"].split("|", 1) if item.get("key") else (item["type"], squeeze(item["title"]))
                if id.startswith("call-"):
                    drops[day, kind, title] = id
                else:
                    touched.add((day, kind, title))
        except (AttributeError, KeyError, TypeError, ValueError):
            continue
    calendar = None if shared is None else on_calendar(shared)
    changes, said, orphans, waiting, released = [], set(), [], set(), set()
    for n, row in enumerate(written):
        if len(row) != 5 or not row[0].startswith("call-"):
            continue
        id, day, how, at, text = row
        body = ours(row)
        if how == FIX:
            orphans.append((n, row, body))
            continue
        if body is None:
            found["kept"] += any(ref in text for ref in hidden)
            try:
                said |= {base(day, i) for i in json.loads(text)["items"]}
            except (AttributeError, KeyError, TypeError, ValueError):
                pass
            continue
        items, blocked = [], False
        for item in body["items"]:
            key = day, item["type"], squeeze(item["title"])
            if item["ref"] not in hidden:
                items.append(item)
            elif key in touched:
                items.append(item)
                blocked = True
            elif item["type"] == "next" and key in drops and (drops[key] not in before or calendar is None or calendar.get((day, key[2]))):
                # The app finds the schedule to cancel by this title, so the title alone stays until that has happened.
                items.append({"type": "next", "title": item["title"], "topic": "기타", "text": "", "state": "off", "sure": "no", "from": "", "ref": item["ref"], "due": ""})
                waiting.add(key)
            elif item["type"] == "next" and (day, key[2]) in (calendar or {}):
                released.add(key)
        found["kept"] += blocked
        said |= {base(day, i) for i in items}
        if items != body["items"]:
            body["items"] = items
            if not items and body["result"] == "ok":
                body["result"] = "none"
            changes.append((n, row, [id, day, how, at, seal(id, day, how, body)]))
    whole = {day: True for _, day, *_ in written}
    for n, row in enumerate(written):
        if len(row) == 5 and row[0].startswith("call-") and row[2] == CALL:
            try:
                whole[row[1]] &= json.loads(row[4])["result"] in ("ok", "none")
            except (AttributeError, KeyError, TypeError, ValueError):
                whole[row[1]] = False
    for n, row, body in orphans:
        try:
            if base(row[1], json.loads(row[4])["item"]) in said:
                continue  # it still hides something
        except (AttributeError, KeyError, TypeError, ValueError):
            pass
        if body is None:
            found["kept"] += 1
            continue
        # Nothing is left to withdraw and the row quotes the title. It becomes a collection that found nothing: an empty row
        # would split the table, and Google would then add new rows in the middle.
        id = f"call-void-{row[1]}-{secrets.token_hex(6)}"
        empty = {"synthetic": True, "result": "none" if whole[row[1]] else "part", "summary": "", "scope": {"calls": "ok"}, "excluded": {}, "items": []}
        changes.append((n, row, [id, row[1], CALL, row[3], seal(id, row[1], CALL, empty)]))
    return changes, {**found, "waiting": len(waiting), "shared": len(released)}


def forget(sheet, inbox, before, tries):
    """One round. Everything is worked out from the sheet each time, so a lost answer or a failure is simply done again.

    sheet.replace([(row number from 0, as it is, as it has to be)]): all or nothing, and it must refuse when a row is not `as it is`.
    sheet.shared(): the rows of the shared schedule. Without it the titles of withdrawn schedules stay.
    """
    personal = set()
    seen = from_calls.calls.build(inbox, personal)
    hidden = personal | {h["ref"] for h in seen["held"]}
    sent, shared, trouble = {}, 0, ""
    for turn in range(tries + 1):
        try:
            written = [list(row) for row in sheet.read()]
            calendar = sheet.shared() if hasattr(sheet, "shared") else None
            changes, found = plan(written, hidden, before, calendar)
            shared = max(shared, found["shared"])
            left = {n for n, *_ in changes}
            done = {**found, "shared": shared, "cleared": len(sent.keys() - left), "left": len(left)}
            if not changes:
                return {**done, "why": ""}
            if not hasattr(sheet, "replace"):
                return {**done, "why": "시트의 줄을 고쳐 쓸 수 없음"}
            if turn == tries:
                return {**done, "why": trouble}
            sent.update((n, new) for n, _, new in changes)
            trouble = "고친 것을 확인하지 못함"
            sheet.replace(changes)
        except Exception as error:  # its words may quote a call
            trouble = f"시트 오류: {type(error).__name__}"
            if isinstance(error, PermissionError):
                break
    return {**NOTHING, "left": len(sent), "why": trouble}
