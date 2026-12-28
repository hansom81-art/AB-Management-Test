#!/usr/bin/env python3
"""The work calls that prototypes/call-log already accepts (call-batch/1) → one row a day for the private work records.

    from_calls.py FOLDER

Personal calls and calls nobody has classified leave only a count. Made-up data only, as in call-log. See docs/work-records.md.
"""
import hashlib
import json
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "call-log"))
import calls  # noqa: E402


def items(call):
    clock, who = call["at"][11:16], " ".join(filter(None, (call["company"], call["contact"])))
    base = {"topic": call["company"] or "통화", "sure": "yes", "from": f"통화 {clock} {who}".strip()[:200], "ref": call["ref"]}
    told = " ".join(filter(None, (call["summary"], *(f"결정: {d}" for d in call["decisions"]))))
    if told:
        yield {**base, "type": "talk", "title": f"{who or '업무'} 통화 {clock}"[:100], "text": told[:1000], "state": "info", "due": ""}
    for task in call["requests"] + call["followups"]:
        if task["state"] == "moved":
            continue  # it goes on as a follow-up of the same call
        due = task["due"] or {}
        fixed = due.get("date") if due.get("status") == "confirmed" else None
        said = "" if fixed or not due else f" (날짜 미확정: {due.get('said') or due.get('date')})"
        yield {**base, "type": "todo", "title": task["text"][:100], "text": (task["text"] + said)[:1000],
               "state": "done" if task["state"] == "done" else "plan", "due": fixed or ""}


def rows(folder):
    """[기록 ID, 날짜, 실행, 기록 시각, 자료]. The same calls give the same row, so sending them again changes nothing."""
    seen, days, out = calls.build(folder), {}, []
    for call in reversed(seen["calls"]):
        days.setdefault(call["at"][:10], []).append(call)
    held = [h["at"][:10] for h in seen["held"]]
    troubled = seen["failed_batches"] or seen["problems"]
    for day in sorted({*days, *held}):
        body = {"synthetic": True, "result": "part" if troubled or day in held else "ok", "summary": "", "scope": {"calls": "part" if troubled else "ok"},
                "excluded": {"unsure": held.count(day), "sensitive": sum(c["withheld"] for c in days.get(day, []))}, "items": [i for c in days.get(day, []) for i in items(c)]}
        text = json.dumps(body, ensure_ascii=False)
        # The time the calls were delivered, never earlier than the day itself.
        out.append([f"call-{day}-{hashlib.sha256(text.encode()).hexdigest()[:12]}", day, "통화 요약", seen["data_at"], text])
    return out


if __name__ == "__main__":
    print(json.dumps(rows(pathlib.Path(sys.argv[1])), ensure_ascii=False, indent=1))
