#!/usr/bin/env python3
"""Shows which committed files need the user's approval to merge. See docs/auto-merge.md."""
import argparse
import json
import subprocess
import sys

from approval import compare
from merge import HELD


def plan(names, policy=(), review=()):
    """`policy`: files that change the approval rules. `review`: files to read for the same reason."""
    held = sorted(n for n in names if n.startswith(HELD) or n in policy)
    ordinary = sorted(set(names) - set(held))
    decision = "none" if not names else "auto" if not held else "split" if ordinary else "approval"
    return {"decision": decision, "approval": held, "ordinary": ordinary,
            "policy": sorted(policy), "review": sorted(review)}


def git(*args, cwd=None):
    return subprocess.run(["git", *args], cwd=cwd, capture_output=True, text=True, check=True).stdout


def changed(base, cwd=None):
    # --no-renames lists the old path too, so moving a protected file is still seen.
    out = git("diff", "--name-only", "--no-renames", "-z", f"{base}...HEAD", cwd=cwd)
    return [n for n in out.split("\0") if n]


def inspect(base, cwd=None):
    names = changed(base, cwd)
    return plan(names, *compare(names, git("merge-base", base, "HEAD", cwd=cwd).strip(), cwd))


def main(argv=None):
    top = argparse.ArgumentParser(description=__doc__)
    top.add_argument("--base", default="origin/main")
    args = top.parse_args(argv)
    try:
        result = inspect(args.base)
    except subprocess.CalledProcessError as err:
        print(f"확인 못 함: {err.stderr.strip()}", file=sys.stderr)
        return 3
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
