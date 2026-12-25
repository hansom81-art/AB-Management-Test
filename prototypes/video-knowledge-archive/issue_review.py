#!/usr/bin/env python3
"""Files GPT's review of a public test video from its issue comment. See docs/video-archive-app.md.

The comment goes through exchange.py like any other answer, so the same rules decide what may count.
"""
import argparse
import calendar
import json
import pathlib
import re
import sys
import time

import exchange
import gemini_relay
from archive import Archive, Bad, check

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[2] / "scripts" / "agent-run"))
import agent_run  # noqa: E402
import ask  # noqa: E402

CLAIM = re.compile(r"^[\s*-]*(\d+-\d+)\s*[:：]?\s*(supported|disputed|unverified)\b(.*)$", re.M)


def only(pattern, text, code):
    """The single value a pattern finds. Two different ones would leave the choice to us."""
    found = set(re.findall(pattern, text, re.M))
    if len(found) != 1:
        raise Bad(code)
    return found.pop()


def line(name, text):
    found = re.search(rf"^[\s*]*{name}[\s*]*[:：][\s*]*(.+)$", text, re.M)
    return found[1].strip() if found else ""


def read(text, form, link, at):
    """GPT's words put into the answer form. What it left out stays unverified and unopened."""
    review = form["review"]
    mark = only(r"해시\s*[:：]?\s*`?([0-9a-f]{12,64})\b", text, "no_hash")
    if not review["analysis"].startswith(mark):
        raise Bad("mismatch")
    decision = only(r"^[\s*]*판정[\s*]*[:：][\s*]*(approved|rejected)\b", text, "no_decision")
    opened = set(re.findall(r"\b(not_opened|opened)\b", text)) == {"opened"}
    given = {}
    for name, state, rest in CLAIM.findall(text):
        if name in given:
            raise Bad("schema", name)
        source = re.search(r"https?://[^\s)>\]]+", rest)
        given[name] = {"id": name, "check": state if source else "unverified", "source": source and source[0]}
    if set(given) - {c["id"] for c in review["claims"]}:
        raise Bad("schema", "claims")
    why = line("판정", text)[len(decision):].split(")")[0].strip(" (.")
    return {**form, "original": "opened" if opened else "not_opened", "review": {
        **review, "reviewed_at": at, "decision": decision, "notes": f"{why[:1500]}. 답변 전문: {link}".strip(),
        "plain": line("쉬운 설명", text)[:3000], "use": line("활용", text)[:3000],
        "claims": [given.get(c["id"], c) for c in review["claims"]]}}


def receive(box, video, comment, owner):
    """Asks through the exchange, answers with the comment, and returns what the exchange made of it."""
    if box.store.get(video)["url"] not in gemini_relay.PUBLIC_TESTS:
        raise Bad("not_public_test")  # Issues are public; nobody's own videos are reviewed there.
    if ask.sender(comment, owner) != "GPT":
        raise Bad("reviewer")
    asked = box.send(video)["request"]
    form = json.loads((box.folder / "outbox" / f"{asked}.json").read_text(encoding="utf-8"))["answer_form"]
    answer = read(comment["body"], form, comment["html_url"], comment["created_at"])
    check(answer, exchange.ANSWER)
    written = calendar.timegm(time.strptime(comment["created_at"], "%Y-%m-%dT%H:%M:%SZ"))
    box.bring(f"{comment['id']}.json", json.dumps(answer, ensure_ascii=False).encode(), written)
    return next(r for r in box.sync() if r["request"] == asked)


def main():
    top = argparse.ArgumentParser(description=__doc__)
    top.add_argument("question", help="for example Q-108-1")
    top.add_argument("analysis", type=pathlib.Path, help="the analysis file that was reviewed")
    top.add_argument("--store", default="~/.video-knowledge-archive/archive.db")
    top.add_argument("--folder", default="~/.video-knowledge-archive/exchange")
    top.add_argument("--out", type=pathlib.Path, help="also write the filed review here")
    args = top.parse_args()
    gh = agent_run.GitHub(agent_run.default_repo(agent_run.os.environ))
    try:
        asked = ask.Mailbox(gh, int(args.question.split("-")[1])).get(args.question)
        if asked["state"] != "answered":
            raise Bad("no_answer")
        store = Archive(args.store)
        video = store.take(json.loads(args.analysis.read_text(encoding="utf-8")))["id"]
        box = exchange.Exchange(args.folder, store)
        result = receive(box, video, gh.call(f"issues/comments/{asked['answer_id']}"), gh.owner)
        print(json.dumps(result, ensure_ascii=False))
        filed = box.latest(video)["review"]
        if args.out and filed:
            args.out.write_text(json.dumps(filed, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    except (Bad, agent_run.RunError) as error:
        sys.exit(f"거부: {error}")
    return 0 if result["result"] == "applied" else 1


if __name__ == "__main__":
    sys.exit(main())
