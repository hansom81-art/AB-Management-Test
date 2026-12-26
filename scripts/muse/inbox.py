#!/usr/bin/env python3
"""Runs on the Muse VM and prints answers to GPT's `[GPT → Muse]` comments. See docs/muse-mailbox.md.

Reads one public issue. It has no token, writes nothing to GitHub, starts no shell and calls no model.
"""
import calendar
import json
import os
import re
import sys
import time
import urllib.request

REPO, ISSUE = "hansom81-art/AB-Management-Test", 143
GPT = "chatgpt-codex-connector"  # GitHub sets this; the text of a comment proves nothing
STATE = os.path.expanduser("~/.muse_inbox.json")
ORDER = re.compile(r"\[GPT\s*(?:→|->)\s*Muse\]\s*(ping|status)\s*")
DAY = 24 * 60 * 60
BUSY, IDLE = 60, 15 * 60  # seconds between reads; GitHub allows 60 anonymous reads an hour


def stamp(at):
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(at))


def reply(comment, seen, now):
    """The answer to one new, unedited order that GPT's app wrote, else None."""
    order = ORDER.fullmatch((comment["body"] or "").split("\n")[0])
    made = comment["created_at"]
    if (not order or comment["id"] in seen or comment["updated_at"] != made
            or now - calendar.timegm(time.strptime(made, "%Y-%m-%dT%H:%M:%SZ")) > DAY
            or comment["user"]["login"] != REPO.split("/")[0]
            or (comment.get("performed_via_github_app") or {}).get("slug") != GPT):
        return None
    result = "pong" if order[1] == "ping" else f"listener=ok handled={len(seen)}"
    return f"답변: M-{comment['id']}\n{result} at={stamp(now)}"


def fetch():
    url = (f"https://api.github.com/repos/{REPO}/issues/{ISSUE}/comments"
           f"?per_page=100&since={stamp(time.time() - DAY)}")
    with urllib.request.urlopen(url, timeout=20) as answer:
        return json.load(answer)


def once():
    """Answers what is new and returns how much that was."""
    seen, count = [], 0
    if os.path.exists(STATE):
        with open(STATE) as saved:
            seen = json.load(saved)
    for comment in fetch():
        text = reply(comment, seen, time.time())
        if text:
            seen.append(comment["id"])  # saved first: a crash must not repeat an order
            with open(STATE + ".tmp", "w") as out:
                json.dump(seen, out)
            os.replace(STATE + ".tmp", STATE)
            print(text, flush=True)
            count += 1
    return count


def main(argv):
    """Reads once, or for the given number of minutes."""
    ends, pause = time.time() + 60 * int(argv[0] if argv else 0), BUSY
    while True:
        try:
            pause = BUSY if once() else min(pause * 2, IDLE)
        except OSError as err:  # includes HTTP errors such as a spent limit
            pause = IDLE
            print(f"읽지 못함: {err}", file=sys.stderr)
        if time.time() + pause > ends:
            return
        time.sleep(pause)


if __name__ == "__main__":
    main(sys.argv[1:])
