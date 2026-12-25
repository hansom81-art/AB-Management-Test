#!/usr/bin/env python3
"""Real token use of this session and, on request, the plan limits. See docs/token-optimization.md.

Prints to the terminal only. A value that was not reported is null, never an estimate.
"""
import argparse
import json
import os
import pathlib
import subprocess
import sys
import tempfile

FIELDS = {"input": "input_tokens", "cache_write": "cache_creation_input_tokens",
          "cache_read": "cache_read_input_tokens", "output": "output_tokens"}
NEAR = 0.9  # share of a limit at which work is saved before it stops


def records(lines):
    for line in lines:
        try:
            item = json.loads(line)
        except ValueError:
            continue
        if isinstance(item, dict):
            yield item


def session_tokens(config, session):
    """Sums what the API reported, per model. Subagents keep their own files."""
    seen = {}
    for path in [*config.glob(f"projects/*/{session}.jsonl"), *config.glob(f"projects/*/{session}/**/*.jsonl")]:
        with path.open(encoding="utf-8", errors="replace") as lines:
            for item in records(lines):
                message = item.get("message")
                if item.get("type") == "assistant" and isinstance(message, dict) and message.get("usage"):
                    # One response is written once per content block; the last copy is complete.
                    seen[message.get("id")] = message
    total = {}
    for message in seen.values():
        row = total.setdefault(message.get("model") or "unknown", {"requests": 0, **dict.fromkeys(FIELDS, 0)})
        row["requests"] += 1
        for name, field in FIELDS.items():
            row[name] += message["usage"].get(field) or 0
    return total or None


def read_limits(lines):
    found = None
    for item in records(lines):
        if item.get("type") == "rate_limit_event":
            found = item.get("rate_limit_info") or found
    windows = (found or {}).get("unifiedWindows")
    if not windows:
        return None
    return {name: {"used": w.get("utilization"), "resets_at": w.get("resetsAt"), "status": w.get("status")}
            for name, w in windows.items()}


def near(limits):
    if not limits:
        return None
    return any((w["used"] or 0) >= NEAR or w["status"] == "rejected" for w in limits.values())


def probe():
    """One short request in an empty folder: no project rules, hooks, tools or trigger variables."""
    env = {k: v for k, v in os.environ.items() if not k.startswith("CCR_TRIGGER_")}
    with tempfile.TemporaryDirectory() as empty:
        try:
            done = subprocess.run(
                ["claude", "-p", "Reply OK", "--model", "haiku", "--effort", "low", "--tools", "",
                 "--setting-sources", "", "--strict-mcp-config", "--output-format", "stream-json", "--verbose"],
                cwd=empty, env=env, stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=90)
        except (OSError, subprocess.TimeoutExpired):
            return None
    return read_limits(done.stdout.splitlines())


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--limits", action="store_true", help="ask the plan limits with one small haiku request")
    args = parser.parse_args(argv)
    config = pathlib.Path(os.environ.get("CLAUDE_CONFIG_DIR") or pathlib.Path.home() / ".claude")
    session = os.environ.get("CLAUDE_CODE_SESSION_ID")
    out = {"session_tokens": session_tokens(config, session) if session else None}
    if args.limits:
        out["limits"] = probe()
        out["checkpoint"] = near(out["limits"])
    print(json.dumps(out, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
