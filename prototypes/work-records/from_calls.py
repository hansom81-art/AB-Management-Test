#!/usr/bin/env python3
"""The work calls that prototypes/call-log already accepts (call-batch/1) → rows for the private work records.

    from_calls.py FOLDER

Personal calls and calls nobody has classified leave only a count. Made-up data only, as in call-log. See docs/work-records.md.
"""
import hashlib
import json
import pathlib
import re
import sys
import unicodedata

for name in ("call-log", "work-intake"):
    sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / name))
import calls  # noqa: E402
import intake  # noqa: E402

CALL, FIX = "통화 요약", "정정"
AGAIN = re.compile(r" \(다시 확인 \d+\)$")


def squeeze(text):
    """As in docs/workspace/schedule.js: what makes two titles the same."""
    text = unicodedata.normalize("NFKC", text).lower()
    return "".join(c for c in text if not c.isspace() and not unicodedata.category(c).startswith("P"))


def holder(body):
    """Where the seal is: the installed app ignores a name it does not know in both places."""
    return body["excluded"] if "items" in body else body


def seal(id, day, how, body):
    """The text of a row, with a mark that no longer fits once anybody changes it."""
    holder(body).pop("seal", None)
    mark = hashlib.sha256("|".join((id, day, how, json.dumps(body, ensure_ascii=False))).encode()).hexdigest()[:16]
    holder(body)["seal"] = mark
    return json.dumps(body, ensure_ascii=False)


def settled(due, at):
    """(the day, "") when it is certain, else ("", why). A day that contradicts the words that were said is not certain."""
    if not due:
        return "", ""
    said = due["said"] and intake.resolve_day(due["said"], intake.epoch(at))
    if due["status"] == "confirmed" and (not said or said == due["date"]):
        return due["date"], ""
    return "", f" (날짜 미확정: {due['said'] or due['date']})"


def items(call):
    clock, who = call["at"][11:16], " ".join(filter(None, (call["company"], call["contact"])))
    base = {"topic": (call["company"] or "통화")[:40], "sure": "yes", "from": f"통화 {clock} {who}".strip()[:200], "ref": call["ref"]}
    told = " ".join(filter(None, (call["summary"], *(f"결정: {d}" for d in call["decisions"]))))
    if told:
        yield {**base, "type": "talk", "title": f"{who or '업무'} 통화 {clock}"[:100], "text": told[:1000], "state": "info", "due": ""}
    for task in call["requests"] + call["followups"]:
        if task["state"] == "moved":
            continue  # it goes on as a follow-up of the same call
        due, why = settled(task["due"], call["at"])
        owner = task.get("owner")
        whose = f" (할 사람: {owner})" if owner and owner != "나" else ""
        yield {**base, "type": "todo", "title": task["text"][:100], "text": (task["text"] + whose + why)[:1000],
               "state": "done" if task["state"] == "done" else "plan", "due": due}
    for plan in call["schedules"]:
        due, why = settled(plan["due"], call["at"])
        yield {**base, "type": "next", "title": plan["text"][:100], "text": (plan["text"] + why)[:1000], "state": plan["state"], "due": due,
               "sure": "no" if why else "yes", "time": plan["time"] or "", "end": plan["end"] or "", "place": (plan["place"] or "")[:100],
               "who": (plan["who"] or "")[:40], "was": plan["was"] or ""}


def on_sheet(written):
    """({(day, type, title): refs} that came from calls and nobody else, {the same: how often we withdrew it})."""
    live, gone, others = {}, {}, set()
    for id, day, how, _, text in written:
        try:
            body = json.loads(text)
            ours = id.startswith("call-")
            if how == FIX:
                item = body["item"]
                kind, title = item["key"].split("|", 1) if item.get("key") else (item["type"], squeeze(item["title"]))
                if ours:
                    live.pop((day, kind, title), None)
                    base = (day, kind, squeeze(AGAIN.sub("", item["title"])))
                    gone[base] = gone.get(base, 0) + 1
                else:
                    others.add((day, kind, title))  # a person has looked at it
            else:
                for item in body["items"]:
                    key = (day, item["type"], squeeze(item["title"]))
                    if ours:
                        live.setdefault(key, [item["title"], set()])[1].add(item["ref"])
                    else:
                        others.add(key)
        except (AttributeError, KeyError, TypeError, ValueError):
            continue  # not a row that the app would take either
    return {k: v for k, v in live.items() if k not in others}, gone


def rows(folder, written=()):
    """[기록 ID, 날짜, 실행, 기록 시각, 자료]: what has to be added to the rows that are `written`. Nothing when it is all there.

    When a call was corrected, or is not about work after all, what only that call had said is withdrawn.
    A call that is merely missing withdraws nothing: a file may be moved, and a work record outlives its recording.
    """
    personal, days, out = set(), {}, []
    seen, (live, gone) = calls.build(folder, personal), on_sheet(written)
    for call in reversed(seen["calls"]):
        days.setdefault(call["at"][:10], []).append(call)
    held = [h["at"][:10] for h in seen["held"]]
    troubled = seen["failed_batches"] or seen["problems"]
    now = set()
    for day in sorted({*days, *held}):
        kept, whose, dropped = [], {}, 0
        for call in days.get(day, []):
            for item in items(call):
                if intake.sensitive({"text": "\n".join(item.values())}):
                    dropped += 1
                    continue
                name = (item["type"], squeeze(item["title"]))
                if whose.setdefault(name, item["topic"]) != item["topic"]:  # the same words with another company: another matter
                    item["title"] = f"{item['title'][:55]} ({item['topic']})"
                times = gone.get((day, item["type"], squeeze(item["title"])), 0)
                if times:  # the app never brings back a title that was taken out
                    item["title"] = f"{item['title'][:85]} (다시 확인 {times})"
                now.add((day, item["type"], squeeze(item["title"])))
                kept.append(item)
        body = {"synthetic": True, "result": "part" if troubled or day in held else "ok", "summary": "", "scope": {"calls": "part" if troubled else "ok"},
                "excluded": {"unsure": held.count(day), "sensitive": dropped + sum(c["withheld"] for c in days.get(day, []))}, "items": kept}
        text = json.dumps(body, ensure_ascii=False)
        # With the revisions: going back to an earlier wording is a new row, not one the app has seen.
        mark = text + json.dumps(sorted((c["ref"], c["revision"]) for c in days.get(day, [])))
        # The time the calls were delivered, never earlier than the day itself.
        id = f"call-{day}-{hashlib.sha256(mark.encode()).hexdigest()[:12]}"
        out.append([id, day, CALL, seen["data_at"], seal(id, day, CALL, body)])
    known = personal | {c["ref"] for c in seen["calls"]} | {h["ref"] for h in seen["held"]}
    for key, (title, refs) in live.items():
        if key in now or not refs <= known:
            continue
        day, kind, name = key
        times = gone.get((day, kind, squeeze(AGAIN.sub("", title))), 0)
        mark = hashlib.sha256(f"{kind}|{name}|{times}".encode()).hexdigest()[:12]
        id = f"call-drop-{day}-{mark}"
        out.append([id, day, FIX, seen["data_at"], seal(id, day, FIX, {"synthetic": True, "item": {"type": kind, "title": title}, "drop": True})])
    have = {row[0] for row in written}
    return [row for row in out if row[0] not in have]


if __name__ == "__main__":
    print(json.dumps(rows(pathlib.Path(sys.argv[1])), ensure_ascii=False, indent=1))
