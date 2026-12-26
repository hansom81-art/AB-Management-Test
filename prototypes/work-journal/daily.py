#!/usr/bin/env python3
"""Turns the journal files GPT saved in a private folder into AB WORKSPACE records.

    daily.py FOLDER OUT [--shared shared.json]

Every run rebuilds the result from all files, so running twice, running late or adding a missing
file is always safe. Files are only read. No network. Made-up data only: see docs/work-journal.md.
"""
import argparse
import datetime as dt
import json
import pathlib
import re
import sys

sys.path.insert(0, str(pathlib.Path(__file__).parents[1] / "work-intake"))
from intake import KST, resolve_day, sensitive, strings, write  # noqa: E402

NAME = re.compile(r"journal-(\d{4}-\d\d-\d\d)-(\d{3})\.json")
DAY = re.compile(r"\d{4}-\d\d-\d\d")
AREAS, SOURCES = ("work", "projects"), ("text", "voice", "photo")
STAGES = {"mentioned": "review", "planned": "plan", "doing": "doing", "done": "done"}
TEXTS = ("title", "place", "equipment", "company", "symptom", "action", "result")
PEOPLE, DATES = ("by", "owner"), ("occurred", "completed", "due")
VALUES = ("area", "stage", *TEXTS, *PEOPLE, *DATES)
FIELDS = {"id", "op", "target", "turns", "source", "said", "confidence", *VALUES}
HEAD = {"schema", "synthetic", "day", "part", "final", "turns", "skipped", "entries"}
LABEL = {"area": "영역", "stage": "상태", "title": "제목", "place": "위치", "equipment": "장비", "company": "업체", "symptom": "증상",
         "action": "조치", "result": "결과", "by": "작성자", "owner": "담당", "occurred": "발생일", "completed": "완료일", "due": "예정일"}
UNCLEAR = "잘 들리지 않았거나 해석이 들어감"
NOT_DONE = "완료했다는 말이 분명하지 않음"
SKIPS = {"personal", "sensitive", "chat"}
# Words that make "done" a question, a guess or a plan.
UNSURE = re.compile(r"\?|[됐했났]나\b|같(?:은데|아|다|던데)|듯|려고|예정|할까|해야|모르겠")
# A name said only as a guess: "팀원 A가 하는 것 같던데".
GUESSED = re.compile(r"\?|같(?:은데|아|다|던데)|듯")
SELF = {"나", "내", "내가", "제가", "저", "본인"}
MONTH_DAY = re.compile(r"(?<![\d년])\s*(\d{1,2})월\s*(\d{1,2})일")


def need(ok, why):
    if not ok:
        raise ValueError(why)


def squeeze(text):
    return re.sub(r"[\W_]+", "", text or "").casefold()


def turns_in(value, first, last):
    need(isinstance(value, list) and all(type(n) is int and first <= n <= last for n in value), "메시지 번호가 범위 밖")
    return set(value)


def day_of(said, day):
    """The date the quoted words name, counted from the journal's day, or None when they could mean several."""
    noon = int(dt.datetime.combine(day, dt.time(12), KST).timestamp())
    found = resolve_day(said, noon)
    pairs = set(MONTH_DAY.findall(said))
    if found or len(pairs) != 1:
        return found
    month, date = map(int, pairs.pop())
    near = []
    for year in (day.year - 1, day.year, day.year + 1):
        try:
            near.append(dt.date(year, month, date))
        except ValueError:
            pass
    near = [d for d in near if abs((d - day).days) <= 90]
    return near[0].isoformat() if len(near) == 1 else None


def read_date(value, day, field, notes):
    if value is None:
        return None
    need(isinstance(value, dict) and set(value) <= {"said", "date", "time"} and isinstance(value.get("said"), str)
         and value["said"].strip(), f"{LABEL[field]} 형식")
    if value.get("date") is not None:
        need(isinstance(value["date"], str) and DAY.fullmatch(value["date"]), f"{LABEL[field]} 형식")
        dt.date.fromisoformat(value["date"])
    if value.get("time") is not None:
        need(isinstance(value["time"], str) and re.fullmatch(r"([01]\d|2[0-3]):[0-5]\d", value["time"]), f"{LABEL[field]} 형식")
    meant = day_of(value["said"], day)
    if value.get("date") and value["date"] != meant:
        notes.append(f"{LABEL[field]} 미확정: \"{value['said']}\"" + (" (말과 날짜가 다름)" if meant else ""))
        meant = None
    elif not meant:
        notes.append(f"{LABEL[field]} 미확정: \"{value['said']}\"")
    return {"said": value["said"], "date": meant, "time": value.get("time")}


def read_file(name, text):
    """One file, checked as a whole. Raises ValueError without quoting the contents."""
    named = NAME.fullmatch(name)
    need(named, "파일 이름 형식")
    data = json.loads(text)
    need(isinstance(data, dict) and set(data) == HEAD and data["schema"] == "work-journal/1", "파일 형식")
    # Real work needs an approved private place with server-side access control first (#162).
    need(data["synthetic"] is True, "합성 자료가 아님")
    need(data["day"] == named[1] and type(data["part"]) is int and data["part"] == int(named[2]), "파일 이름과 내용의 날짜나 번호가 다름")
    need(type(data["final"]) is bool and isinstance(data["entries"], list), "파일 형식")
    span = data["turns"]
    need(isinstance(span, list) and len(span) == 2 and all(type(n) is int for n in span) and 1 <= span[0] <= span[1], "메시지 범위")
    need(isinstance(data["skipped"], dict) and set(data["skipped"]) <= SKIPS, "제외 목록 형식")
    dt.date.fromisoformat(data["day"])
    data["covered"] = set().union(*(turns_in(v, *span) for v in data["skipped"].values()))
    return data


def read_entry(e, data):
    """One entry reduced to what can be checked. Returns (entry, notes)."""
    need(isinstance(e, dict) and not set(e) - FIELDS and isinstance(e.get("id"), str) and e["id"], "항목 형식")
    op = e.get("op", "new")
    need(op in ("new", "fix", "drop") and not (op == "new" and e.get("target")), "op와 target")
    need(op == "new" or e.get("target") or e.get("title"), "고칠 항목의 id나 제목이 없음")
    turns = turns_in(e.get("turns"), *data["turns"])
    need(turns, "메시지 번호 없음")
    need(isinstance(e.get("said"), str) and e["said"].strip(), "원문 인용 없음")
    day, notes = dt.date.fromisoformat(data["day"]), []
    made = {"id": e["id"], "op": op, "target": e.get("target"), "day": data["day"], "turns": sorted(turns), "said": e["said"],
            "title": e.get("title"), "source": e.get("source"), "set": {}}
    if op == "drop":
        return made, notes
    if op == "fix":  # "Only the changed fields" is what a fix is told to write.
        e = {"source": "text", "confidence": "high", **e}
        made["source"] = e["source"]
    need(e.get("source") in SOURCES and e.get("confidence") in ("high", "low"), "출처나 신뢰도")
    if op == "new":
        need(e.get("title") and e.get("area") and e.get("stage"), "제목, 영역, 상태 중 빠진 것이 있음")
    given = [k for k in VALUES if k in e and (op == "new" or e[k] is not None)]
    for key in given:
        value = e[key]
        if key in DATES:
            value = read_date(value, day, key, notes)
            if value and value["date"] and squeeze(value["said"]) not in squeeze(e["said"]):
                value["date"] = None
                notes.append(f"{LABEL[key]} 미확정: 인용한 말에 없는 날짜")
        elif value is not None:
            need(isinstance(value, str) and value.strip(), f"{LABEL[key]} 형식")
            value = value.strip()
        if key == "area":
            need(value in AREAS, "영역")
        if key == "stage":
            need(value in STAGES, "상태")
            if value == "done" and (UNSURE.search(e["said"]) or e["source"] == "photo" or e["confidence"] == "low"):
                value = "mentioned"
                notes.append(NOT_DONE)
        if key in PEOPLE and value:
            if value in SELF:
                known = re.search(r"내가|제가|나는|저는|나도|저도|직접", e["said"])
            else:
                known = squeeze(value) in squeeze(e["said"]) and not GUESSED.search(e["said"])
            value = ("본인" if value in SELF else value) if known else None
            if not known:
                notes.append(f"{LABEL[key]} 미상: 분명히 말하지 않은 이름은 쓰지 않음")
        made["set"][key] = value
    if e["confidence"] == "low":
        notes.append(UNCLEAR)
    return made, notes


def build(files):
    """{name: text} → everything known, who still has to look at what, and what went wrong."""
    failures, held, packets = [], [], {}
    for name in sorted(files):
        try:
            data = read_file(name, files[name])
            packets[data["day"], data["part"]] = data
        except (ValueError, KeyError, TypeError) as error:
            failures.append({"file": name if NAME.fullmatch(name) else "이름이 다른 파일",
                             "reason": "JSON이 아님" if isinstance(error, json.JSONDecodeError) else str(error) or "형식 오류"})
    records, home, seen, days = [], {}, set(), {}
    for (day, part), data in sorted(packets.items()):
        for n, raw in enumerate(data["entries"], 1):
            where = {"file": f"journal-{day}-{part:03}.json", "entry": n}
            try:
                found = sensitive({"text": "\n".join(strings(raw))})
                if found:
                    # Which entry and why, never what it said.
                    held.append({**where, "reason": "민감정보 의심: " + ", ".join(found)})
                    data["covered"] |= turns_in(raw.get("turns"), *data["turns"])
                    continue
                entry, notes = read_entry(raw, data)
                need(entry["id"] not in seen, "같은 id가 이미 있음")
                apply(entry, notes, records, home)
                seen.add(entry["id"])
                data["covered"] |= set(entry["turns"])
            except (ValueError, KeyError, TypeError, AttributeError) as error:
                failures.append({**where, "reason": str(error) or "형식 오류"})
        d = days.setdefault(day, {"day": day, "closed": False, "parts": [], "next": 1, "missing_parts": [], "missing_turns": [],
                                  "read_twice": [], "skipped": {k: 0 for k in sorted(SKIPS)}})
        first, last = data["turns"]
        d["missing_parts"] += range(d["parts"][-1] + 1 if d["parts"] else 1, part)
        d["missing_turns"] += [*range(d["next"], first), *(n for n in range(first, last + 1) if n not in data["covered"])]
        d["read_twice"] += range(first, min(d["next"], last + 1))
        d["next"] = max(d["next"], last + 1)
        d["parts"].append(part)
        d["closed"] = data["final"]
        for kind, numbers in data["skipped"].items():
            d["skipped"][kind] += len(set(numbers))
    alike(records)
    for d in days.values():
        del d["next"]
        d["complete"] = d["closed"] and not (d["missing_parts"] or d["missing_turns"])
    return {"schema": "work-journal-state/1", "synthetic": True, "records": [r for r in records if not r["dropped"]],
            "dropped": [r["id"] for r in records if r["dropped"]], "days": [days[k] for k in sorted(days)],
            "held": held, "failures": failures}


def apply(entry, notes, records, home):
    values, step = entry["set"], {k: entry[k] for k in ("id", "op", "day", "turns", "source", "said")}
    if entry["op"] != "new":
        # Another day's chat cannot see the ids, so there the exact title says which one is meant.
        titled = [r for r in records if not r["dropped"] and squeeze(r["title"]) == squeeze(entry["title"])]
        record = home.get(entry["target"]) if entry["target"] else titled[0] if len(titled) == 1 else None
        need(record, "고칠 항목을 찾지 못함")
        if entry["op"] == "drop":
            # Dropping a later step takes back that step only; dropping the first one takes back the record.
            if entry["target"] in (None, record["id"]):
                record["dropped"] = True
            else:
                need(False, "이어진 진행은 취소 대신 fix로 고쳐야 함")
        else:
            for key in DATES:
                if values.get(key) and record[key] and record[key]["time"] and not values[key]["time"]:
                    notes.append(f"{LABEL[key]} 시각 확인: 바뀐 날짜에도 {record[key]['time']}인지 말하지 않음")
            step["changed"] = {k: [record[k], v] for k, v in values.items() if v != record[k]}
            record.update(values)
            fixed = {LABEL[k] for k in values}
            record["notes"] = [n for n in record["notes"] if n.split(" ")[0] not in fixed
                               and not ("stage" in values and n == NOT_DONE)]
    else:
        same = [r for r in records if not r["dropped"] and r["area"] == values["area"] and squeeze(r["title"]) == squeeze(values["title"])
                and all(not r[k] or not values.get(k) or squeeze(r[k]) == squeeze(values[k]) for k in ("place", "equipment"))]
        if not same:
            record = {"id": entry["id"], **{k: values.get(k) for k in VALUES}, "notes": [], "steps": [], "dropped": False}
            records.append(record)
        else:
            record = same[-1]
            merge(record, values, notes)
    record["notes"] += [n for n in notes if n not in record["notes"]]
    step["action"] = " · ".join(values[k] for k in ("action", "result") if values.get(k)
                                and values.get("stage", record["stage"]) in ("doing", "done")) or None
    step["by"] = values.get("by")
    record["steps"].append(step)
    home[entry["id"]] = record


def merge(record, values, notes):
    """A later mention of the same work. It adds and advances, but never silently replaces a stated fact."""
    order = list(STAGES)
    for key, value in values.items():
        old = record[key]
        if value is None or key in ("area", "title"):
            continue
        if key == "stage":
            if order.index(value) >= order.index(old):
                record[key] = value
                if order.index(value) > order.index(old) and not {UNCLEAR, NOT_DONE} & set(notes):
                    record["notes"] = [n for n in record["notes"] if n not in (UNCLEAR, NOT_DONE)]  # now said plainly
            elif old == "done" and value in ("planned", "doing"):
                record[key] = "mentioned"
                notes.append("완료했다고 한 뒤 다시 진행 중이라고 함")
        elif old is None:
            record[key] = value
        elif key in DATES or key in PEOPLE:
            a, b = (x["date"] or x["said"] if key in DATES else x for x in (old, value))
            if a != b and key != "by":  # Each step keeps who did it.
                notes.append(f"{LABEL[key]} 상충: {a} / {b}")
        elif key in ("symptom", "action", "result") and squeeze(value) not in squeeze(old):
            record[key] = f"{old} → {value}"


def alike(records):
    """Point out records that may be one work under two titles. A person decides; nothing is joined."""
    live = [r for r in records if not r["dropped"]]
    for n, a in enumerate(live):
        for b in live[n + 1:]:
            if a["equipment"] and squeeze(a["equipment"]) == squeeze(b["equipment"]) \
                    and (not a["place"] or not b["place"] or squeeze(a["place"]) == squeeze(b["place"])):
                b["notes"].append(f"\"{a['title']}\"과 같은 업무일 수 있음")


def app_state(record):
    return "review" if record["notes"] else STAGES[record["stage"]]


def schedule(state):
    """What is still to come, inside the app only. Undated plans come last instead of getting a guessed day."""
    due = [{"id": r["id"], "title": r["title"], **r["due"]}
           for r in state["records"] if r["due"] and r["stage"] != "done"]
    return sorted(due, key=lambda d: (d["date"] is None, d["date"] or "", d["title"]))


def current(state):
    """The short list GPT reads before saving, so that a new day's chat reuses the same titles and ids."""
    last = max((d["day"] for d in state["days"]), default="")
    return {"schema": "work-journal-current/1", "synthetic": True, "until": last, "records": [
        {k: r[k] for k in ("id", "area", "title", "stage", "place", "equipment")} | {"due": r["due"] and r["due"]["date"]}
        for r in state["records"] if r["stage"] != "done" or r["steps"][-1]["day"] == last]}


def workspace(state, shared):
    """The team's summary in the shape of docs/workspace/model.js: approved records only, without quotes.

    shared: {record id: {"by": person, "at": UTC time}}, written by a person. Nothing is shared by default.
    """
    people, out = {}, {"schema": 1, "synthetic": True, "people": [], "work": [], "projects": [], "lab": [], "library": []}

    def person(name):
        if name not in people:
            people[name] = f"j{len(people) + 1}"
            out["people"].append({"id": people[name], "name": name, "role": "member"})
        return people[name]

    for r in state["records"]:
        ok = shared.get(r["id"])
        if not ok or not ok.get("by") or not ok.get("at"):
            continue
        label = LABEL if r["stage"] in ("doing", "done") else {**LABEL, "action": "할 일"}  # a plan is not an action taken
        summary = ". ".join(f"{label[k]}: {r[k]}" for k in ("place", "equipment", "company", "symptom", "action", "result") if r[k])
        out[r["area"]].append({
            "id": r["id"], "title": r["title"], "state": app_state(r), "owner": person(r["owner"] or "미상"), "share": "team",
            "summary": summary or "아직 자세한 내용이 없습니다.", "from": sorted({s["day"] for s in r["steps"]}),
            # A note may repeat the speaker's words, so the team sees only what it is about.
            "check": sorted({n.split(":")[0].split("\"")[0].strip() or "같은 업무일 수 있음" for n in r["notes"]}),
            "due": r["due"] and r["stage"] != "done" and {"date": r["due"]["date"], "time": r["due"]["time"]} or None,
            "approved": {"by": person(ok["by"]), "at": ok["at"]},
            # Only the day is known, not the time. Newest first, as the app shows them.
            "actions": [{"at": s["day"], "by": person(s["by"] or "조치자 미상"), "text": s["action"]}
                        for s in reversed(r["steps"]) if s["action"]]})
    return out


def module(team):
    return ("// Made by prototypes/work-journal/daily.py from the made-up conversation there. Do not edit or put real records here.\n"
            f"export default {json.dumps(team, ensure_ascii=False, indent=1)};\n")


def main(argv=None):
    parser = argparse.ArgumentParser()
    parser.add_argument("folder", type=pathlib.Path)
    parser.add_argument("out", type=pathlib.Path)
    parser.add_argument("--demo", type=pathlib.Path, help="공개 시험판에 넣을 합성 예시 파일(docs/workspace/journal.js)")
    parser.add_argument("--shared", type=pathlib.Path, help="팀 공개를 승인한 기록의 목록")
    args = parser.parse_args(argv)
    if args.folder.resolve() == args.out.resolve():
        parser.error("결과는 수집함과 다른 폴더에 저장해야 합니다")
    names = [p for p in args.folder.iterdir() if p.is_file() and p.suffix == ".json"]
    state = build({p.name: p.read_bytes().decode("utf-8", "replace") for p in names})
    shared = json.loads(args.shared.read_text("utf-8")) if args.shared else {}
    write(args.out / "private.json", {**state, "schedule": schedule(state)})
    write(args.out / "current.json", current(state))
    team = workspace(state, shared)
    write(args.out / "workspace.json", team)
    if args.demo:
        args.demo.write_text(module(team), "utf-8")
    look = [r for r in state["records"] if r["notes"]]
    print(json.dumps({"records": len(state["records"]), "check": len(look), "held": len(state["held"]),
                      "failures": state["failures"], "days": state["days"]}, ensure_ascii=False, indent=1))
    return 1 if state["failures"] or not all(d["complete"] for d in state["days"]) else 0


if __name__ == "__main__":
    sys.exit(main())
