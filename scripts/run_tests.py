#!/usr/bin/env python3
"""Runs every test file, several at once, without letting them spoil each other. See docs/agent-run.md.

Real browsers use more than one core each. Started all together they fail for lack of time, not for a fault in the app (#325).
So the work running at once is kept to what the machine has, each file gets its own temporary folder, and a file that measures
time (`ALONE = True`) runs after the others, by itself. Nothing is retried: a failure is a failure.
"""
import argparse
import os
import pathlib
import re
import subprocess
import sys
import tempfile
import threading
import time

ROOT = pathlib.Path(__file__).resolve().parents[1]


def weigh(path):
    """How many cores a file is counted as: two when it starts a browser. None: it needs the machine for itself."""
    text = path.read_text(encoding="utf-8")
    if re.search(r"^ALONE = True\b", text, re.M):
        return None
    return 2 if ".browser.cjs" in text else 1


def schedule(files, cores, run):
    """Calls run(path) for each file: first those that share, the heaviest first, never above `cores`; then the others one by one."""
    weights = {f: weigh(f) for f in files}
    waiting = sorted((f for f in files if weights[f]), key=lambda f: -weights[f])
    free, changed, threads = cores, threading.Condition(), []

    def work(path, share):
        nonlocal free
        try:
            run(path)
        finally:
            with changed:
                free += share
                changed.notify()
    with changed:
        while waiting:
            path = next((f for f in waiting if min(weights[f], cores) <= free), None)
            if path is None:
                changed.wait()
                continue
            waiting.remove(path)
            share = min(weights[path], cores)
            free -= share
            threads.append(threading.Thread(target=work, args=(path, share)))
            threads[-1].start()
    for thread in threads:
        thread.join()
    for path in files:
        if weights[path] is None:
            run(path)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("names", nargs="*", help="test_x or tests/test_x.py; all when left out")
    parser.add_argument("--tests", type=pathlib.Path, default=ROOT / "tests")
    parser.add_argument("--logs", type=pathlib.Path, help="keep each file's output here")
    parser.add_argument("--cores", type=int, default=len(os.sched_getaffinity(0)) if hasattr(os, "sched_getaffinity") else os.cpu_count() or 1)
    parser.add_argument("--limit", type=int, default=600, help="seconds for one file")
    options = parser.parse_args(argv)
    files = [options.tests / f"{pathlib.Path(n).stem}.py" for n in options.names] or sorted(options.tests.glob("test_*.py"))
    missing = [f.name for f in files if not f.is_file()]
    if missing or not files:
        parser.error(f"no such test: {', '.join(missing) or options.tests}")
    if options.logs:
        options.logs.mkdir(parents=True, exist_ok=True)
    failed, total, skipped, began = [], 0, 0, time.monotonic()

    def run(path):
        nonlocal total, skipped
        start = time.monotonic()
        with tempfile.TemporaryDirectory(prefix="tests-", ignore_cleanup_errors=True) as folder:
            try:
                done = subprocess.run([sys.executable, "-m", "unittest", "discover", "-s", str(options.tests), "-p", path.name], cwd=ROOT, text=True,
                                      stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=options.limit, env={**os.environ, "TMPDIR": folder})
                code, output = done.returncode, done.stdout
            except subprocess.TimeoutExpired as error:
                code, output = "timeout", (error.stdout or b"").decode(errors="replace") if isinstance(error.stdout, bytes) else error.stdout or ""
        ran, left = re.search(r"^Ran (\d+) test", output, re.M), re.search(r"skipped=(\d+)", output)
        if options.logs:
            (options.logs / f"{path.stem}.log").write_text(output, encoding="utf-8")
        with lock:
            total += int(ran[1]) if ran else 0
            skipped += int(left[1]) if left else 0
            # A file without a test proves nothing (Python 3.12 and later also end with 5).
            if code != 0 or not ran or ran[1] == "0":
                failed.append(path.stem)
                print(f"FAILED {path.stem} ({code})\n{output}", flush=True)
            else:
                print(f"ok {path.stem} {time.monotonic() - start:.0f}s{f' (skipped {left[1]})' if left else ''}", flush=True)
    lock = threading.Lock()
    schedule(files, max(1, options.cores), run)
    print(f"{len(files)} files, {total} tests, {skipped} skipped, {len(failed)} files failed, {time.monotonic() - began:.0f}s{': ' + ', '.join(sorted(failed)) if failed else ''}")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
