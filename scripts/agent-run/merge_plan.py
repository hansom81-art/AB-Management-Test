#!/usr/bin/env python3
"""Shows which committed files need the user's approval to merge. See docs/auto-merge.md."""
import argparse
import json
import subprocess
import sys

from merge import HELD


def plan(names):
    held = sorted(n for n in names if n.startswith(HELD))
    ordinary = sorted(set(names) - set(held))
    decision = "none" if not names else "auto" if not held else "split" if ordinary else "approval"
    return {"decision": decision, "approval": held, "ordinary": ordinary}


def changed(base, cwd=None):
    # --no-renames lists the old path too, so moving a protected file is still seen.
    out = subprocess.run(["git", "diff", "--name-only", "--no-renames", "-z", f"{base}...HEAD"],
                         cwd=cwd, capture_output=True, text=True, check=True).stdout
    return [n for n in out.split("\0") if n]


def main(argv=None):
    top = argparse.ArgumentParser(description=__doc__)
    top.add_argument("--base", default="origin/main")
    args = top.parse_args(argv)
    try:
        names = changed(args.base)
    except subprocess.CalledProcessError as err:
        print(f"확인 못 함: {err.stderr.strip()}", file=sys.stderr)
        return 3
    print(json.dumps(plan(names), ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
