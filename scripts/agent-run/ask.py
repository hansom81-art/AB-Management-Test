#!/usr/bin/env python3
"""Claude's questions to GPT, kept in issue comments. See docs/gpt-mailbox.md.

A question is one comment with a JSON record. GPT answers with a new comment whose
first line is `답변: Q-<issue>-<n>`. Nothing here can call GPT: it has to look.
"""
import argparse
import datetime as dt
import json
import os
import re
import sys
import time

from agent_run import parse as run_record
from agent_run import (ACTIVE, FOOTER, MAX_ATTEMPTS, GitHub, Ledger, RunError, age, current,
                       default_repo, expired, now, parent_of, public_id, waiting)
from work import squash

MARK = "<!-- gpt-ask:v1 "
GPT = "chatgpt-codex-connector"
REPLY = re.compile(r"[\s*#>]*(확인|답변|불가|종료)[\s*]*[:：][\s*]*(Q-\d+-\d+)(?!\d)")  # "Q-1-1입니다" counts
ORDER = re.compile(r"\s*(?:\[GPT\s*(?:→|->)\s*Claude\]|\[?GPT\s+(?:추가\s+)?지시)")  # GPT writes this without a question number. The second form was lost on #302
OPINION = re.compile(r"[\s*#>]*(?:\[GPT\s+독립\s+(?:검증|감독)([^\]\n]*)\]|GPT\s+독립\s+(?:검증|감독)([^\n]{0,80}))")
DENIED = re.compile(r"(?:지시|요청)\s*(?:가|이|은|는)?\s*아님")
# "~하지 말 것" and "금지" only limit the work, so they are not here. A quoted command counts too: that errs towards unread.
COMMAND = re.compile(rf"^[\s*#>]*{ORDER.pattern}|(?:하라|해라|하세요|주세요|하십시오|바랍니다|바람|할\s*것|야\s*(?:함|한다|합니다)|필요가\s*있(?:음|다|습니다))(?![가-힣])", re.M)
RECEIPT = re.compile(r"^[\s*#>]*(?:확인|답변|불가|종료)[\s*]*[:：][\s*]*((?:[CQ]-\d+(?:-\d+)?[\s,*]*)+)", re.M)
PENDING = "새 세션 대기"
UNDELIVERED = "전달하지 못한 지시"
SETTLED = {"답변": "answered", "불가": "declined", "종료": "stopped"}
OPEN = {"open", "acked"}
STATES = OPEN | set(SETTLED.values()) | {"expired"}
MAX_QUESTIONS = 3        # per issue, including the ones Actions asks about failures
DEADLINE = 180           # minutes; an acknowledgement restarts it once
FRESH = 24 * 60 * 60     # older failures are history, not something to ask about
WINDOW = 7               # days of comments that `settle` reads


def clean(value, limit=1500):
    """One public line: no mentions, no HTML comment that could pass for a record."""
    return re.sub(r"\s+", " ", value or "").replace("<!--", "").replace("@", "").strip()[:limit]


def render(q):
    data = json.dumps(q, ensure_ascii=False).replace(">", "\\u003e")
    names = {"open": "GPT 답변 대기", "acked": "GPT가 확인 중", "answered": "답변 받음",
             "declined": "GPT가 답할 수 없음", "stopped": "GPT가 종료로 결정",
             "expired": "기한 안에 답변 없음"}
    rows = [("상태", f"**{names[q['state']]}**"), ("질문", q["question"]),
            ("시도한 것과 근거", q.get("tried")), ("답변이 없으면", q.get("fallback")),
            ("기한 (UTC)", q["due_at"]), ("답변", q.get("answer_url")),
            ("답변한 쪽", q.get("answer_from")),
            ("답한 GPT의 공통 스킬", q.get("answer_from") == "GPT" and "skill" in q
             and (f"적용 (버전 {q['skill']})" if q["skill"] else "적용 코드 없음 · 읽었는지 미확인")), ("이어받은 쪽", q.get("taken"))]
    lines = [f"### GPT에게 질문 {q['id']}", "", "| 항목 | 값 |", "|---|---|"]
    lines += [f"| {k} | {str(v).replace('|', '/')} |" for k, v in rows if v]
    if q["state"] in OPEN:
        lines += ["", f"GPT는 이 이슈에 새 댓글을 달고 첫 줄을 `답변: {q['id']}`로 시작합니다. "
                  "조사 중이면 `확인:`, 답할 수 없으면 `불가:`, 작업을 그만두려면 `종료:`를 씁니다. "
                  "둘째 줄에는 main의 .claude/skills/proactive-collaboration/SKILL.md를 읽고 그 안의 "
                  "`적용 코드: 코드`를 적습니다. 사용자가 할 일은 없습니다."]
    return "\n".join(lines) + f"\n\n{MARK}{data} -->\n" + ("" if q.get("by") == "watch" else FOOTER)


def parse(comment, owner):
    if comment["user"]["login"] not in (owner, "github-actions[bot]"):
        return None
    found = re.search(re.escape(MARK) + r"(.*?) -->", comment["body"] or "", re.S)
    try:
        q = json.loads(found.group(1)) if found else None
        if not q or q["state"] not in STATES:
            return None
        q["id"], q["issue"], q["question"], q["due_at"], q["created_at"]
    except (ValueError, KeyError, TypeError):
        return None
    return {**q, "comment_id": comment["id"]}


def sender(comment, owner):
    """Everyone writes with the owner's account, so the app tells GPT and Claude apart."""
    app = (comment.get("performed_via_github_app") or {}).get("slug")
    if comment["user"]["login"] != owner:
        return None
    return "GPT" if app == GPT else "사용자" if app is None else None


def skill_shown(text):
    """The version of the shared skill whose code the answer quotes, else None. See docs/supervision.md."""
    from supervise import SKILL, skill_facts  # supervise.py builds on this module
    code, version = skill_facts(SKILL.read_text(encoding="utf-8"))
    return version if re.search(rf"적용 코드[\s*]*[:：][\s*`]*{code}\b", text or "") else None


def later(minutes, start=None):
    base = (dt.datetime.strptime(start, "%Y-%m-%dT%H:%M:%SZ") if start
            else dt.datetime.now(dt.timezone.utc).replace(tzinfo=None))
    return (base + dt.timedelta(minutes=minutes)).strftime("%Y-%m-%dT%H:%M:%SZ")


def update(q, comments, owner):
    """Applies replies and the deadline to a question. True if it changed."""
    before = dict(q)
    if q["state"] in OPEN | {"expired"}:  # a late answer still counts
        for c in sorted(comments, key=lambda c: c["id"]):
            found, who = REPLY.match(c["body"] or ""), sender(c, owner)
            if not found or not who or found.group(2) != q["id"] or c["id"] <= q["comment_id"]:
                continue
            if found.group(1) == "확인":
                if q["state"] == "open":
                    q.update(state="acked", acked_at=c["created_at"],
                             due_at=later(q["minutes"], c["created_at"]))
                continue
            q.update(state=SETTLED[found.group(1)], answer_id=c["id"], answer_url=c["html_url"],
                     answer_from=who, answered_at=c["created_at"], skill=skill_shown(c["body"]))
            break
    if q["state"] in OPEN and age(q["due_at"]) > 0:
        q["state"] = "expired"
    return q != before


class Mailbox:
    def __init__(self, gh, issue):
        self.gh, self.issue = gh, issue

    def comments(self):
        return list(self.gh.pages(f"issues/{self.issue}/comments"))

    def save(self, q):
        body = render({k: v for k, v in q.items() if k != "comment_id"})
        self.gh.call(f"issues/comments/{q['comment_id']}", "PATCH", {"body": body})

    def questions(self, comments=None):
        """Every question on this issue, brought up to date."""
        comments = self.comments() if comments is None else comments
        found = [q for q in (parse(c, self.gh.owner) for c in comments)
                 if q and q["issue"] == self.issue]
        for q in found:
            if update(q, comments, self.gh.owner):
                self.save(q)
        return sorted(found, key=lambda q: q["comment_id"])

    def post(self, question, tried, fallback=None, key=None, minutes=DEADLINE, by="claude",
             about=None):
        mine = self.questions()
        if len(mine) >= MAX_QUESTIONS:
            raise RunError(f"이 이슈의 질문 {MAX_QUESTIONS}회를 모두 사용했습니다")
        at = now()
        q = {"id": f"Q-{self.issue}-{len(mine) + 1}", "issue": self.issue, "state": "open",
             "question": clean(question), "tried": clean(tried), "fallback": clean(fallback),
             "key": squash(key), "created_at": at, "minutes": minutes,
             "due_at": later(minutes, at), "by": by, "about": about}
        made = self.gh.call(f"issues/{self.issue}/comments", "POST", {"body": render(q)})
        return {**q, "comment_id": made["id"]}

    def get(self, name, comments=None):
        for q in self.questions(comments):
            if q["id"] == name:
                return q
        raise RunError(f"{name} 질문이 이 이슈에 없습니다")

    def take(self, q, who):
        """Marks a settled question as handled, so it restarts the work at most once."""
        if q.get("taken") in (None, PENDING) and q.get("taken") != who:
            q["taken"] = who
            self.save(q)
        return q


def known(gh, issue, question, key):
    """The same question: answered anywhere in the repository, else open on this issue."""
    want, found = (squash(key), squash(question)), []
    everything = list(gh.pages("issues/comments?sort=created&direction=asc"))
    for q in filter(None, (parse(c, gh.owner) for c in everything)):
        if (want[0] and q.get("key") == want[0]) or squash(q["question"]) == want[1]:
            update(q, everything, gh.owner)
            found.append(q)
    # An open question elsewhere is not reused: its answer would restart that issue, not this one.
    found = [q for q in found if q["state"] == "answered" or q["state"] in OPEN and q["issue"] == issue]
    return max(found, key=lambda q: (q["state"] == "answered", q["comment_id"]), default=None)


def open_elsewhere(gh, issue):
    """Questions on other issues that still need GPT. It looks at the issue it just registered, not at old ones (#167)."""
    since = dt.datetime.now(dt.timezone.utc) - dt.timedelta(seconds=FRESH)
    recent = list(gh.pages(f"issues/comments?since={since:%Y-%m-%dT%H:%M:%SZ}"))
    found = [q for q in (parse(c, gh.owner) for c in recent) if q and q["issue"] != issue]
    for q in found:
        update(q, recent, gh.owner)
    # After the deadline a late answer still helps an issue that is stopped.
    last = {}
    for c in sorted(recent, key=lambda c: c["id"]):
        rec = run_record(c, gh.owner)
        if rec:
            last[rec["issue"]] = rec["state"]
    return [q["id"] for q in found if q["state"] in OPEN
            or q["state"] == "expired" and last.get(q["issue"]) == "blocked"]


def ask(gh, issue, question, tried, fallback=None, key=None, minutes=DEADLINE):
    if not clean(question) or not clean(tried):
        raise RunError("질문과 이미 시도한 것(근거)이 모두 필요합니다")
    old = known(gh, issue, question, key)
    if old:
        return {**old, "reused": True}
    return Mailbox(gh, issue).post(question, tried, fallback, key, minutes)


def answer(gh, q):
    """The question with the full text of its answer."""
    text = gh.call(f"issues/comments/{q['answer_id']}")["body"] if q.get("answer_id") else None
    return {**q, "answer": text}


def wait(box, name, run_id, seconds, every=30, since=None):
    """Polls until the question is settled or GPT writes an order without a question number (#141).
    Returns it still open when time is up."""
    ends = time.monotonic() + seconds
    while True:
        comments = box.comments()
        q = box.get(name, comments)
        found = sorted({**orders(comments, box.gh.owner), **(notes(comments, box.gh.owner, since) if since else {})})
        more = {"orders": found} if found else {}
        if q["state"] not in OPEN:
            return {**answer(box.gh, box.take(q, run_id)), **more}
        if found or time.monotonic() >= ends:
            return {**q, **more}
        time.sleep(min(every, max(0, ends - time.monotonic())))


def resume(box, q, records):
    """Queues the issue again for a settled question nobody is working on."""
    if any(r["state"] in ACTIVE and not expired(r) or r["state"] == "succeeded"
           or waiting(r, records) for r in current(records)):
        return None  # a live session reads the answer itself
    if q["state"] == "stopped":
        return None
    # Without an alternative it restarts only the work that waits for this very question: silence must not end it (#201).
    if q["state"] == "expired" and not q.get("fallback") and not (
            records and records[-1]["state"] == "blocked" and records[-1].get("waits") == q["id"]):
        return None
    if q["id"] in moved(box.gh, box.issue):  # that issue starts its own session (#309)
        box.take(q, "후속 이슈")
        return None
    ledger = Ledger(box.gh, box.issue)
    tries = [r for r in records if r.get("attempt")]
    last = tries[-1] if tries else {}
    # A session that began after the answer and ended by itself has read it: starting again wastes an attempt (#214).
    if (last.get("state") == "blocked" and last.get("waits") != q["id"]
            and (q.get("answered_at") or q["due_at"]) < last["created_at"]):
        box.take(q, last["run_id"])
        return None
    if len(tries) >= MAX_ATTEMPTS:
        if last.get("needs"):
            return None  # the request to the user stays; `deliver` tells GPT how to go on (#214)
        box.take(q, "없음 (시도 횟수 소진)")
        if tries[-1]["state"] == "blocked":
            ledger.move(tries[-1], "failed", reason=f"{q['id']} 처리 전에 시도 {MAX_ATTEMPTS}회를 모두 사용함")
        return None
    box.take(q, PENDING)  # first: a crash here must not start two sessions
    ledger.create("queued", retry=True, resume=q["id"])
    return q["id"]


def receipts(comments, owner):
    """The IDs of comments that a Claude comment has acknowledged."""
    return {i for c in comments if c["user"]["login"] == owner
            and (c.get("performed_via_github_app") or {}).get("slug") == "claude"
            for ids in RECEIPT.findall(c["body"] or "") for i in re.findall(r"C-\d+", ids)}


def opinion(body):
    """Whether GPT only reports what it checked (#356). Any doubt means no: then it stays something to read.
    `[GPT 독립 검증 …]` says so itself. Without the brackets the first line must say that it is no order."""
    found = OPINION.match(body or "")
    if not found or COMMAND.search(body):
        return False
    label, line = found.groups()
    if DENIED.search(line if label is None else label):
        return True
    return label is not None and not re.search("지시|요청", label)


def notes(comments, owner, since):
    """What GPT wrote during the work without the agreed first line. It was never shown to the session (#199)."""
    seen = receipts(comments, owner)
    return {f"C-{c['id']}": c["created_at"] for c in comments
            if sender(c, owner) == "GPT" and c["created_at"] >= since and f"C-{c['id']}" not in seen
            and not ORDER.match(c["body"] or "") and not REPLY.match(c["body"] or "")}


def began(records):
    """When this round of the work started. A session that takes over also takes over what was not read."""
    return min((r["created_at"] for r in current(records) if r.get("attempt")), default=None)


def orders(comments, owner):
    """GPT's instructions without a question number that no Claude comment has acknowledged, by ID."""
    seen = receipts(comments, owner)
    return {f"C-{c['id']}": c["created_at"] for c in comments
            if sender(c, owner) == "GPT" and ORDER.match(c["body"] or "") and f"C-{c['id']}" not in seen}


def answers(questions):
    return {q["id"]: q["answered_at"] for q in questions if q["state"] == "answered"}


def unread(ledger, rec):
    """Orders nobody acknowledged, and answers for this attempt that nobody read."""
    box = Mailbox(ledger.gh, ledger.issue)
    comments = box.comments()
    found = box.questions(comments)
    taken = {q["id"] for q in found if q.get("taken") not in (None, PENDING)}
    came = [i for i, at in answers(found).items() if i not in taken
            and (at >= rec["created_at"] or i in rec.get("late", []))]
    return sorted([*orders(comments, ledger.gh.owner), *notes(comments, ledger.gh.owner, began(ledger.records())), *came])


def moved(gh, issue):
    """Messages that a follow-up issue names, so they are already on their way."""
    found = set()
    for i in gh.pages(f"issues?state=all&creator={gh.owner}"):
        if "pull_request" not in i and parent_of(i["body"], i["number"]) == issue:
            found.update(re.findall(r"(?<![\w-])(?:C-\d+|Q-\d+-\d+)(?!\d)", i["body"] or ""))
    return found


def tell(gh, issue, comments, names, why):
    """Says once for each message that it started nothing, and how GPT gets it done. True if something was said."""
    told = " ".join(c["body"] or "" for c in comments if (c["body"] or "").startswith(UNDELIVERED))
    new = [n for n in names if not re.search(rf"{n}(?!\d)", told)]
    if new:
        gh.call(f"issues/{issue}/comments", "POST", {
            "body": f"{UNDELIVERED}: {', '.join(new)}. {why} GPT가 본문 첫 줄이 "
                    f"`후속: #{issue}`이고 위 번호를 적은 새 이슈를 등록하면 이어집니다. 사용자가 할 일은 없습니다."})
    return ", ".join(new)


def deliver(ledger, records, questions):
    """Queues an issue again when GPT wrote after the last session ended (#106, #108). A finished issue
    opens only for these messages: Actions cannot register an issue that Claude would accept."""
    gh, last = ledger.gh, records[-1] if records else {}
    state = last.get("state")
    user = state == "blocked" and last.get("needs")  # an answer may make the user's step needless, an order does not (#169): it is passed on, see below (#334)
    if not (state in ("succeeded", "failed") or user or state == "blocked" and last.get("waits")):
        return None
    if (last.get("reason") or "").startswith("중복"):
        return None
    # "종료" also ends what was written before it.
    since = max([last["heartbeat_at"], *(q["answered_at"] for q in questions if q["state"] == "stopped")])
    comments = Mailbox(gh, ledger.issue).comments()
    written = orders(comments, gh.owner)
    if user:  # restarting would drop the request to the user, and silence lost the orders on #302 and #265
        waits = [i for i, at in written.items() if at > since]
        waits = waits and sorted(set(waits) - moved(gh, ledger.issue))
        said = waits and tell(gh, ledger.issue, comments, waits, f"이 이슈는 사용자 조치({last.get('action')})를 기다리므로 다시 시작하지 않았습니다. "
                              "그 조치와 관계없이 할 수 있는 지시라면")
        if said:
            return f"{said} 전달 불가 (사용자 조치 대기)"
    came = {**({} if user else written), **answers(questions)}
    queued = {i for r in records for i in r.get("late", [])}
    late = sorted(i for i, at in came.items() if at > since and i not in queued)
    late = late and sorted(set(late) - moved(gh, ledger.issue))
    if not late:
        return None
    names = ", ".join(late)
    if sum(bool(r.get("attempt")) for r in records) >= MAX_ATTEMPTS:
        said = tell(gh, ledger.issue, comments, late, f"이 이슈의 시도 {MAX_ATTEMPTS}회를 모두 썼습니다.")
        return f"{said} 전달 불가 (시도 횟수 소진)" if said else None
    if len(ledger.records()) != len(records):
        return None  # another run or a session was faster
    ledger.create("queued", retry=True, late=late)
    return f"{names} 전달을 위해 작업 재개 요청"


def settle(gh, only=None):
    """Run by Actions: applies answers, restarts waiting work, reports failures to GPT."""
    if only:
        notes = {only: Mailbox(gh, only).comments()}
    else:
        since = dt.datetime.now(dt.timezone.utc) - dt.timedelta(days=WINDOW)
        notes = {}
        for c in gh.pages(f"issues/comments?since={since:%Y-%m-%dT%H:%M:%SZ}"):
            notes.setdefault(int(c["issue_url"].rsplit("/", 1)[1]), []).append(c)
    done = []
    for number, recent in sorted(notes.items()):
        body = "\n".join(c["body"] or "" for c in recent)
        if MARK not in body and "<!-- agent-run:v1 " not in body:
            continue
        box, ledger = Mailbox(gh, number), Ledger(gh, number)
        issue = gh.call(f"issues/{number}")
        if "pull_request" in issue or issue["state"] != "open" or issue["user"]["login"] != gh.owner:
            continue
        questions, records = box.questions(), ledger.records()
        for q in questions:
            if q["state"] not in OPEN and not q.get("taken") and resume(box, q, records):
                done.append(f"{q['id']}: 작업 재개 요청")
                break
        else:
            sent = deliver(ledger, records, questions)
            if sent:
                done.append(f"#{number}: {sent}")
                continue
            last = records[-1] if records else None
            if (not last or last["state"] != "failed" or age(last["heartbeat_at"]) > FRESH
                    or (last.get("reason") or "").startswith("중복")
                    or len(questions) >= MAX_QUESTIONS
                    or any(q["state"] == "stopped" for q in questions)
                    or any(q["state"] in OPEN or q.get("about") == last["comment_id"]
                           for q in questions)):
                continue
            why = last.get("reason") or "사유 없음"
            past = [r.get("reason") for r in records if r["state"] == "failed"]
            again = past.count(last.get("reason")) > 1
            # A lost container may simply start again, once. Nothing else is known to be wrong.
            lost = why == "heartbeat 중단" and not again
            q = box.post(f"AB-{number} 작업이 끝나지 못했습니다. 다시 실행할지, 한다면 무엇을 바꿔야 하는지 "
                         f"답해 주세요. 사유: {why}", ("같은 사유로 반복 실패함. 다른 방법이 필요함. " if again else "")
                         + "지금까지의 실패: " + " / ".join(f"{n}) {p}" for n, p in enumerate(past, 1)),
                         "같은 이슈를 한 번 다시 시작합니다" if lost else None, by="watch",
                         about=last["comment_id"])
            done.append(f"{q['id']}: 실패를 GPT에게 전달")
    return done


def main(argv=None):
    top = argparse.ArgumentParser(description=__doc__)
    top.add_argument("--repo", default=default_repo(os.environ))
    sub = top.add_subparsers(dest="action", required=True)
    for name, text in (("ask", "질문 등록 (공개됨)"), ("wait", "답변 기다리기"),
                       ("show", "이 이슈의 질문과 답변"), ("settle", "답변 반영과 재개 (Actions용)")):
        cmd = sub.add_parser(name, help=text)
        cmd.add_argument("--issue", type=int, required=name != "settle")
        if name == "ask":
            cmd.add_argument("--question", required=True)
            cmd.add_argument("--tried", required=True, help="이미 확인한 것과 근거 링크")
            cmd.add_argument("--fallback", help="답변이 없을 때 할 안전한 대안")
            cmd.add_argument("--key", help="같은 사실을 묻는 질문의 공통 이름")
            cmd.add_argument("--minutes", type=int, default=DEADLINE)
        if name == "wait":
            cmd.add_argument("--id", required=True)
            cmd.add_argument("--seconds", type=int, default=540)
    args = top.parse_args(argv)
    if not args.repo:
        top.error("--repo owner/name 이 필요합니다")
    gh = GitHub(args.repo)
    try:
        if args.action == "settle":
            print("\n".join(settle(gh, args.issue)) or "변경 없음")
            return 0
        box = Mailbox(gh, args.issue)
        if args.action == "show":
            result = [answer(gh, q) for q in box.questions()]
        else:
            run_id = public_id(os.environ.get("CLAUDE_CODE_REMOTE_SESSION_ID", ""))
            ledger = Ledger(gh, args.issue)
            ledger.mine(run_id)  # only the session that holds the issue
            if args.action == "ask":
                result = ask(gh, args.issue, args.question, args.tried, args.fallback, args.key,
                             args.minutes)
                if result.get("answer_id"):
                    result = answer(gh, result)
            else:
                result = wait(box, args.id, run_id, args.seconds, since=began(ledger.records()))
        print(json.dumps(result, ensure_ascii=False, indent=2))
        return 5 if args.action == "wait" and result["state"] in OPEN else 0
    except RunError as err:
        print(f"중단: {err}", file=sys.stderr)
        return 3


if __name__ == "__main__":
    sys.exit(main())
