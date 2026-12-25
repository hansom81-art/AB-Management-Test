#!/usr/bin/env python3
"""Connects recorded Antigravity CLI runs to the research queue of prototypes/gemini-research-bridge.

Like the adapter it never starts the CLI. `new` prints the command to run on the PC, and whoever runs it
leaves stdout.jsonl, stderr.txt and, last, exit.txt in the request's folder. `collect` reads them.
"""
import argparse
import datetime as dt
import importlib.util
import json
import os
import pathlib
import sys

HERE = pathlib.Path(__file__).resolve().parent
CONFIRM = ("personal_login", "credits_off", "sandbox", "rules_loaded")


def _load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


adapter = _load("antigravity_adapter", HERE / "adapter.py")
bridge = _load("gemini_research_bridge", HERE.parent / "gemini-research-bridge" / "bridge.py")


class RecordedCli(bridge.Transport):
    provider = adapter.PROVIDER
    timeout = 24 * 3600  # a person may start the command later

    def __init__(self, runs, version="", user_settings=None, env=None, confirmed=None):
        self.runs, self.version = pathlib.Path(runs), version
        self.user_settings, self.env, self.confirmed = user_settings or {}, env or {}, confirmed or {}
        self.command = None

    def gate(self, request):
        problems = adapter.preflight(self.version, self.user_settings, self.env, self.confirmed)
        if problems:
            raise bridge.Blocked("; ".join(problems))

    def start(self, request):
        self.command = adapter.prepare(request, self.runs)
        return f"agy-{request['id']}"

    def poll(self, run_id, request):
        folder = self.runs / request["id"]
        try:
            code = (folder / "exit.txt").read_text("utf-8").strip()
        except FileNotFoundError:
            return "running", None
        if code != "killed" and not code.lstrip("-").isdecimal():
            return "failed", "exit.txt에 종료 코드가 없음"
        killed = code == "killed"
        out = adapter.read_run(request, (folder / "stdout.jsonl").read_text("utf-8"),
                               (folder / "stderr.txt").read_text("utf-8"), 0 if killed else int(code),
                               dt.datetime.now(dt.timezone.utc), killed)
        if out["state"] == "blocked":
            raise bridge.Blocked(out["reason"])
        if out["state"] == "failed":
            return "failed", out["reason"]
        return "completed", json.dumps(out["result"], ensure_ascii=False)


def main(argv=None):
    parser = argparse.ArgumentParser(description="Antigravity CLI 조사 연결 시험판. CLI를 실행하지 않는다.")
    parser.add_argument("--store", required=True, help="조사 기록 파일. Git 저장소 밖의 비공개 위치")
    parser.add_argument("--runs", required=True, help="실행 폴더를 만들 위치. Git 저장소 밖")
    commands = parser.add_subparsers(dest="command", required=True)
    new = commands.add_parser("new", help="요청을 접수하고 PC에서 실행할 명령 만들기")
    new.add_argument("ask")
    new.add_argument("--question", action="append", required=True)
    new.add_argument("--cli-version", required=True, help="agy --version의 값")
    new.add_argument("--user-settings", required=True, help="CLI의 사용자 settings.json")
    new.add_argument("--confirm", nargs="*", default=[], choices=CONFIRM, help="PC 화면에서 직접 확인한 것")
    commands.add_parser("collect", help="기록된 실행 결과 가져오기").add_argument("id")
    args = parser.parse_args(argv)
    queue = bridge.Queue(args.store)
    try:
        if args.command == "new":
            settings = json.loads(pathlib.Path(args.user_settings).read_text("utf-8"))
            transport = RecordedCli(args.runs, args.cli_version, settings, os.environ, dict.fromkeys(args.confirm, True))
            job, created = queue.submit(bridge.make_request(args.ask, args.question), transport)
            if created:
                job = queue.tick(job["id"], transport)
            shown = {"created": created, "command": transport.command}
        else:
            job = queue.tick(args.id, RecordedCli(args.runs))
            shown = {"review": job["review"]}
        print(json.dumps({"id": job["id"], "state": job["state"], "reason": job["reason"], **shown},
                         ensure_ascii=False, indent=1))
    finally:
        queue.close()


if __name__ == "__main__":
    try:
        main()
    except (bridge.Invalid, bridge.Blocked, PermissionError, OSError, json.JSONDecodeError) as error:
        sys.exit(f"중단: {error}")
