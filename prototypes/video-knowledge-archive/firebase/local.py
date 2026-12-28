#!/usr/bin/env python3
"""The video archive's screen on Google's Auth and Firestore emulators. This computer only, made-up records only.

No account, key or real project is used, and the emulators forget everything when this stops, unless --data is given.
See "Firestore 로컬 연결" in docs/video-archive-app.md.
"""
import argparse
import http.server
import importlib.util
import json
import os
import pathlib
import re
import signal
import socket
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request

HERE = pathlib.Path(__file__).parent
APP = HERE.parent
sys.path.insert(0, str(APP))
spec = importlib.util.spec_from_file_location("video_archive_serve", APP / "serve.py")
serve = importlib.util.module_from_spec(spec)
spec.loader.exec_module(serve)

PROJECT, OWNER = "demo-archive", "owner-test"
SDK = ("firebase-app.js", "firebase-auth.js", "firebase-firestore-lite.js")
CDN = re.compile(rb"https://www\.gstatic\.com/firebasejs/[\d.]+/(firebase-app\.js)")
JAR = "cloud-firestore-emulator-v1.20.2.jar"  # firebase-tools 15.0.0. Newer tools need Java 25.


def files(sdk):
    """The app's own screen files with this folder's api.js on top. No sw.js: this trial keeps no copy in the browser."""
    found = {k: v for k, v in serve.FILES.items() if k != "/sw.js"}
    found |= {f"/{p.name}": p for p in (HERE / "web").iterdir()} | {f"/{n}": APP / n for n in ("schema.json", "sections.json")}
    out = {k: (p.read_bytes(), serve.TYPES.get(p.suffix, "application/json")) for k, p in found.items()}
    for name in SDK:
        code = CDN.sub(rb"./\1", (sdk / name).read_bytes())
        if b"gstatic.com/firebasejs" in code:
            raise SystemExit(f"{name}: 이 버전의 Firebase 파일은 외부 주소를 부릅니다")
        out[f"/sdk/{name}"] = code, serve.TYPES[".js"]
    return out


class Handler(serve.Handler):
    def handle_api(self):
        if self.headers.get("Host", "").rsplit(":", 1)[0] not in ("127.0.0.1", "localhost"):
            self.close_connection = True
            return self.data(403, {"error": "host"})
        found = self.server.files.get(self.path.split("?")[0])
        if self.command != "GET" or not found:
            self.close_connection = True
            return self.data(404, {"error": "not_found"})
        self.reply(200, *found)

    do_GET = do_POST = do_PATCH = do_DELETE = handle_api

    def send_header(self, name, value):
        # The browser itself may reach the two emulators and nothing else, not even YouTube's player.
        if name == "Content-Security-Policy":
            value = re.sub(r"connect-src 'self'; frame-src [^;]+;", f"connect-src 'self' {self.server.reach}; frame-src 'none';", value)
        super().send_header(name, value)


class Server(http.server.ThreadingHTTPServer):
    daemon_threads = True

    def __init__(self, port, found, config):
        super().__init__(("127.0.0.1", port), Handler)
        self.files = found | ({"/config.json": (json.dumps(config).encode(), "application/json")} if config else {})
        self.reach = " ".join(f"http://{config[k]}" for k in ("auth", "firestore")) if config else ""

    def handle_error(self, request, client_address):
        """Python's default prints a traceback, which could include content."""


def free():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def ask(url, body=None):
    # Never through a proxy: these are addresses on this computer.
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    request = urllib.request.Request(url, body and json.dumps(body).encode(), {"Content-Type": "application/json", "Authorization": "Bearer owner"})
    with opener.open(request, timeout=5) as answer:
        return answer.read()


def emulators(tools, folder, proxy, data=None):
    """Starts both. Whatever they ask of the internet goes to a proxy that is not there."""
    jar = pathlib.Path(os.environ.get("FIREBASE_EMULATORS_PATH") or pathlib.Path.home() / ".cache/firebase/emulators") / JAR
    if not jar.is_file():
        raise SystemExit(f"{jar}가 없습니다. 먼저 firebase setup:emulators:firestore로 받으세요")
    host, port = proxy.rsplit(":", 1)
    auth, store, hub, log, socket_port = (free() for _ in range(5))
    rules = (HERE / "firestore.rules").read_text(encoding="utf-8")
    if rules.count("'OWNER_UID'") != 1:
        raise SystemExit("규칙 파일에 OWNER_UID가 한 번 있어야 합니다")
    (folder / "firestore.rules").write_text(rules.replace("OWNER_UID", OWNER), encoding="utf-8")
    at = lambda n, **more: {"host": "127.0.0.1", "port": n, **more}  # noqa: E731
    (folder / "firebase.json").write_text(json.dumps({"firestore": {"rules": "firestore.rules"}, "emulators": {
        "auth": at(auth), "firestore": at(store, websocketPort=socket_port), "hub": at(hub), "logging": at(log), "ui": {"enabled": False}, "singleProjectMode": True}}))
    env = {k: os.environ[k] for k in ("PATH", "HOME", "FIREBASE_EMULATORS_PATH", "LANG") if k in os.environ} | {
        "TMPDIR": str(folder),  # Where the tool notes its own address. Shared, a second run would save the first one's records.
        "CI": "1", "NO_UPDATE_NOTIFIER": "1", "XDG_CONFIG_HOME": str(folder), "NO_PROXY": "127.0.0.1,localhost", "no_proxy": "127.0.0.1,localhost",
        "JAVA_TOOL_OPTIONS": f"-Dhttp.proxyHost={host} -Dhttp.proxyPort={port} -Dhttps.proxyHost={host} -Dhttps.proxyPort={port} -Dhttp.nonProxyHosts=localhost|127.*",
        **{k: f"http://{proxy}" for k in ("HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy")}}
    job = subprocess.Popen(["node", str(tools / "firebase-tools/lib/bin/firebase.js"), "emulators:start", "--only", "auth,firestore", "--project", PROJECT,
                            *([f"--export-on-exit={data}"] if data else []), *([f"--import={data}"] if data and (data / "firebase-export-metadata.json").is_file() else [])],
                           cwd=folder, env=env, stdin=subprocess.DEVNULL, stdout=(folder / "emulators.log").open("wb"), stderr=subprocess.STDOUT, start_new_session=True)
    config = {"projectId": PROJECT, "auth": f"127.0.0.1:{auth}", "firestore": f"127.0.0.1:{store}"}
    try:
        for _ in range(120):
            if job.poll() is not None:
                raise SystemExit("에뮬레이터가 시작되지 않았습니다:\n" + (folder / "emulators.log").read_text(errors="replace")[-2000:])
            try:
                ask(f"http://{config['firestore']}/")
                ask(f"http://{config['auth']}/")
                break
            except (OSError, urllib.error.URLError):
                time.sleep(0.5)
        else:
            raise SystemExit("에뮬레이터가 60초 안에 시작되지 않았습니다")
        # The one account that the rules let in. "owner" is what is typed into the login screen.
        ask(f"http://{config['auth']}/identitytoolkit.googleapis.com/v1/projects/{PROJECT}/accounts:batchCreate", {"allowOverwrite": True, "users": [
            {"localId": OWNER, "email": "owner@example.com", "emailVerified": True,
             "providerUserInfo": [{"providerId": "google.com", "rawId": "owner", "email": "owner@example.com"}]}]})
    except BaseException:
        stop(job)
        raise
    return job, config


def stop(job):
    """The tool and the Java program it started."""
    for sign, wait in ((signal.SIGINT, 20), (signal.SIGKILL, 5)):
        try:
            os.killpg(job.pid, sign)
            job.wait(wait)
        except (ProcessLookupError, subprocess.TimeoutExpired):
            continue


def main():
    top = argparse.ArgumentParser(description=__doc__)
    top.add_argument("--tools", type=pathlib.Path, required=True, help="node_modules with firebase 13.5.1 and firebase-tools 15.0.0, outside this repository")
    top.add_argument("--port", type=int, default=8069)
    top.add_argument("--proxy", default="127.0.0.1:9", help="where anything that tries to leave this computer is sent; by default nothing listens there")
    top.add_argument("--data", type=pathlib.Path, help="folder outside any repository that keeps the made-up records between runs; without it they are forgotten")
    args = top.parse_args()
    if not re.fullmatch(r"127\.0\.0\.1:\d+", args.proxy):
        top.error("--proxy는 이 컴퓨터의 주소여야 합니다")
    data = args.data and args.data.expanduser().resolve()
    if data and any((p / ".git").exists() for p in (data, *data.parents)):
        top.error("--data는 저장소 밖이어야 합니다")  # This repository is public.
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
    with tempfile.TemporaryDirectory(prefix="archive-emulators-") as folder:
        found = files(args.tools / "firebase")
        job, config = emulators(args.tools.resolve(), pathlib.Path(folder), args.proxy, data)
        try:
            server = Server(args.port, found, config)
            print(json.dumps({"url": f"http://localhost:{server.server_port}/", **config, "log": f"{folder}/emulators.log"}), flush=True)
            server.serve_forever()
        except KeyboardInterrupt:
            pass
        finally:
            stop(job)


if __name__ == "__main__":
    main()
