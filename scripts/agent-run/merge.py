#!/usr/bin/env python3
"""Merges this session's own PR once GitHub has verified it. See docs/auto-merge.md."""
import argparse
import json
import os
import subprocess
import sys
import time

from agent_run import VERIFY, GitHub, RunError, default_repo
from approval import compare

# These can widen permissions, run code in every session, or loosen this gate.
HELD = (".github/", ".claude/settings", ".claude/hooks/", ".mcp.json",
        "scripts/agent-run/merge.py", "scripts/agent-run/approval.py", "tests/test_merge.py")


def git(*args):
    return subprocess.run(["git", *args], capture_output=True, text=True, check=True).stdout.strip()


def policy(names, sha):
    """Files that change the approval rules themselves, compared with the main they branched from."""
    try:
        git("fetch", "--quiet", "origin", "main")
        return compare(names, git("merge-base", "FETCH_HEAD", sha), head=sha)[0]
    except subprocess.CalledProcessError as err:
        raise RunError(f"승인 기준이 바뀌는지 확인하지 못했습니다: {(err.stderr or '').strip()[:200]}")


def ready(gh, number, branch, sha):
    """True to merge, False to wait; raises when this PR must not be merged here."""
    pr = gh.call(f"pulls/{number}")
    if pr["state"] != "open" or pr["draft"]:
        raise RunError("열려 있고 초안이 아닌 PR만 병합합니다")
    head = pr["head"]
    if (pr["user"]["login"] != gh.owner or not head["repo"]
            or head["repo"]["full_name"].lower() != gh.repo.lower()
            or not branch.startswith("claude/") or head["ref"] != branch or head["sha"] != sha):
        raise RunError("이 세션의 현재 브랜치와 커밋으로 만든 PR만 병합합니다")
    if pr["base"]["ref"] != "main":
        raise RunError("main으로 향하는 PR만 병합합니다")
    names = {n for f in gh.pages(f"pulls/{number}/files")
             for n in (f["filename"], f.get("previous_filename")) if n}
    held = sorted(n for n in names if n.startswith(HELD))
    if held or len(names) < pr["changed_files"]:
        raise RunError(f"사용자 승인이 필요한 파일입니다: {', '.join(held) or '목록을 다 읽지 못함'}")
    rules = policy(names, sha)
    if rules:
        raise RunError(f"승인 기준을 바꾸는 PR은 사용자가 직접 병합합니다: {', '.join(rules)}")
    runs = [r for r in gh.call(f"actions/runs?head_sha={sha}&event=pull_request")["workflow_runs"]
            if r["path"].split("@")[0] == VERIFY]
    if any(r["status"] == "completed" and r["conclusion"] != "success" for r in runs):
        raise RunError("agent-run verify가 실패했습니다")
    if pr["mergeable"] is False:
        raise RunError("main과 충돌합니다")
    return bool(runs) and all(r["status"] == "completed" for r in runs) and pr["mergeable"] is True


def merge(gh, number, branch, sha, tries=10, wait=5):
    for turn in range(tries):
        if ready(gh, number, branch, sha):
            # Pinning the commit stops a later push from slipping in unverified.
            done = gh.call(f"pulls/{number}/merge", "PUT", {"merge_method": "merge", "sha": sha})
            return {"pr": number, "merged": done["merged"], "commit": done["sha"]}
        if turn < tries - 1:
            time.sleep(wait)
    raise RunError("검증이 아직 끝나지 않았습니다. 잠시 뒤 다시 실행하세요")


def main(argv=None):
    top = argparse.ArgumentParser(description=__doc__)
    top.add_argument("--repo", default=default_repo(os.environ))
    top.add_argument("--pr", type=int, required=True)
    args = top.parse_args(argv)
    if not args.repo:
        top.error("--repo owner/name 이 필요합니다")
    try:
        result = merge(GitHub(args.repo), args.pr, git("branch", "--show-current"),
                       git("rev-parse", "HEAD"))
        print(json.dumps(result, ensure_ascii=False))
        return 0
    except RunError as err:
        print(f"병합 안 함: {err}", file=sys.stderr)
        return 3


if __name__ == "__main__":
    sys.exit(main())
