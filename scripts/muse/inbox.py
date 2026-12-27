#!/usr/bin/env python3
"""Runs on the Muse VM and carries out GPT's `[GPT → Muse]` comments. See docs/muse-mailbox.md.

Reads one public issue. It has no token, writes nothing to GitHub, starts no shell and calls no model.
"""
import calendar
import fcntl
import hashlib
import http.client
import json
import os
import re
import sys
import tempfile
import time
import urllib.request

REPO, ISSUE = "hansom81-art/AB-Management-Test", 143
GPT = "chatgpt-codex-connector"  # GitHub sets this; the text of a comment proves nothing
STATE = os.path.expanduser("~/.muse_inbox.json")
ORDER = re.compile(r"\[GPT\s*(?:→|->)\s*Muse\]\s*(ping|status|test)\s*")
DAY = 24 * 60 * 60
BUSY, IDLE = 60, 15 * 60  # seconds between reads; GitHub allows 60 anonymous reads an hour
TRIES = 2  # an order that stopped halfway is started once more, never again
SAMPLE = "5f91c9ae8c65c8ad11027e35fd075ff7d4d4afe4a635c5e27ed4e6079ebf885b"


def stamp(at):
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(at))


def load():
    """{"beat": last successful read, "orders": {id: {order, tries, answer}}}"""
    if not os.path.exists(STATE):
        return {"beat": None, "orders": {}}
    with open(STATE) as saved:
        state = json.load(saved)
    if isinstance(state, list):  # the first version kept only the IDs
        state = {"beat": None, "orders": {str(i): {"order": "", "tries": 1, "answer": f"답변: M-{i}"} for i in state}}
    return state


def save(state):
    with open(STATE + ".tmp", "w") as out:
        json.dump(state, out, ensure_ascii=False)
    os.replace(STATE + ".tmp", STATE)


def wanted(comment, now):
    """The order in a new, unedited comment that GPT's app wrote, else None."""
    order = ORDER.fullmatch((comment["body"] or "").split("\n")[0])
    made = comment["created_at"]
    if (not order or comment["updated_at"] != made
            or now - calendar.timegm(time.strptime(made, "%Y-%m-%dT%H:%M:%SZ")) > DAY
            or comment["user"]["login"] != REPO.split("/")[0]
            or (comment.get("performed_via_github_app") or {}).get("slug") != GPT):
        return None
    return order[1]


def sample():
    """Fixed, harmless work: write numbers to a temporary file, sort them, compare with the known result."""
    with tempfile.TemporaryDirectory() as folder:
        path = os.path.join(folder, "numbers")
        with open(path, "w") as out:
            out.writelines(f"{n * 7919 % 10007}\n" for n in range(10007))
        with open(path) as made:
            text = "\n".join(map(str, sorted(map(int, made))))
    found = hashlib.sha256(text.encode()).hexdigest()
    if found != SAMPLE:
        raise ValueError(f"sha256={found[:12]}")
    return f"test=ok sha256={found[:12]}"


def work(order, state):
    if order == "ping":
        return "pong"
    if order == "status":
        done = [o for o in state["orders"].values() if o["answer"]]
        return f"listener=ok handled={len(done)} failed={sum(o['answer'].startswith('불가') for o in done)}"
    return sample()


def fetch():
    url = (f"https://api.github.com/repos/{REPO}/issues/{ISSUE}/comments"
           f"?per_page=100&since={stamp(time.time() - DAY)}")
    with urllib.request.urlopen(url, timeout=20) as answer:
        return json.load(answer)


def carry_out(number, entry, state):
    """Counts the attempt before it starts, so that a crash cannot repeat an order without end."""
    while not entry["answer"]:
        error = "중단됨"
        if entry["tries"] < TRIES:
            entry["tries"] += 1
            save(state)
            try:
                result = work(entry["order"], state)
                entry["answer"] = f"답변: M-{number}\n{result} tries={entry['tries']} at={stamp(time.time())}"
                break
            except Exception as err:
                error = f"{type(err).__name__}: {err}"
        if entry["tries"] >= TRIES:
            entry["answer"] = f"불가: M-{number}\n{error} tries={entry['tries']} at={stamp(time.time())}"
    save(state)  # before printing: `show` can print a lost answer again
    print(entry["answer"], flush=True)


def once():
    """Carries out what is new or was interrupted and returns how much that was."""
    state, count = load(), 0
    comments = fetch()
    state["beat"] = stamp(time.time())
    for comment in comments:
        number, order = str(comment["id"]), wanted(comment, time.time())
        if order:
            state["orders"].setdefault(number, {"order": order, "tries": 0, "answer": None})
    for number, entry in state["orders"].items():
        if not entry["answer"]:
            carry_out(number, entry, state)
            count += 1
    save(state)
    return count


def show():
    """Prints the last read and every saved answer. Reads no network."""
    state = load()
    print(f"마지막 확인: {state['beat'] or '없음'}")
    for number, entry in state["orders"].items():
        print(entry["answer"] or f"처리 중: M-{number} tries={entry['tries']}")


def main(argv):
    """Reads once, or for the given number of minutes. `show` prints what is saved."""
    if argv[:1] == ["show"]:
        return show()
    with open(STATE + ".lock", "w") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            print("이미 실행 중", file=sys.stderr)
            return
        listen(60 * int(argv[0] if argv else 0))


def listen(seconds):
    ends, pause = time.time() + seconds, BUSY
    while True:
        try:
            pause = BUSY if once() else min(pause * 2, IDLE)
        except (OSError, ValueError, http.client.HTTPException) as err:  # a spent limit, a cut-off answer
            pause = IDLE
            print(f"읽지 못함: {err}", file=sys.stderr)
        if time.time() + pause > ends:
            return
        time.sleep(pause)


if __name__ == "__main__":
    main(sys.argv[1:])
