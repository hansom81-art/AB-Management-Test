#!/usr/bin/env python3
"""Tells the owner that a project is deployed, after looking at the deployed files. See docs/release-alert.md.

release.py check [프로젝트]     looks at the real addresses and changes nothing
release.py announce 프로젝트 --stage trial|final --line "한 줄 결과" --pr P [--left "안 된 것" ...] [--confirmed 댓글주소]
"""
import argparse
import datetime
import hashlib
import json
import pathlib
import re
import subprocess
import sys
import urllib.request

ROOT = pathlib.Path(__file__).parents[1]
LIST = ROOT / "docs" / "install" / "projects.json"
SITE = "https://hansom81-art.github.io/AB-Management-Test/"
REPO = "hansom81-art/AB-Management-Test"
VERSION = re.compile(r"\d{8}-[0-9a-f]{8}")
FILE = re.compile(r"https://github\.com/hansom81-art/[\w.-]+/releases/download/[\w.%+-]+/[\w.%+-]+")
STORE = re.compile(r"https://(play\.google\.com/store/apps/details\?id=[\w.]+|apps\.microsoft\.com/detail/\w+)")
COMMENT = re.compile(rf"https://github\.com/{REPO}/issues/\d+#issuecomment-(\d+)")
SYSTEMS = {"Android", "iOS", "Windows", "macOS", "Linux"}
DAYS = 7


class Refused(Exception):
    pass


def problems(data):
    """What is wrong with the list itself. Nothing is fetched."""
    out, ids = [], [p.get("id") for p in data["projects"]]
    if len(set(ids)) != len(ids):
        out.append("프로젝트 id가 겹침")
    for p in data["projects"]:
        def bad(text, name=p.get("id")):
            out.append(f"{name}: {text}")
        if not re.fullmatch(r"[a-z0-9-]{1,40}", p.get("id") or ""):
            bad("id 형식")
        if not (p.get("name") and p.get("about")) or p.get("state") not in ("trial", "final", "building"):
            bad("name, about, state가 필요함")
        if not p.get("os") or set(p["os"]) - SYSTEMS:
            bad("os가 올바르지 않음")
        if p.get("state") != "final" and not p.get("left"):
            bad("시험판과 준비 중인 앱은 아직 안 된 것(left)을 적어야 함")
        kind = p.get("kind")
        if (kind == "soon") != (p.get("state") == "building"):
            bad("배포 전인 앱만 kind를 soon, state를 building으로 적음")
        if kind == "soon":
            if p.get("path") or p.get("url"):
                bad("배포 전인 앱에는 주소를 적지 않음")
        elif kind in ("pwa", "web"):
            if not re.fullmatch(r"[a-z][a-z-]*/", p.get("path") or ""):
                bad("path가 올바르지 않음")
        elif kind == "file":
            if not FILE.fullmatch(p.get("url") or "") or not re.fullmatch(r"[0-9a-f]{64}", p.get("sha256") or "") or not p.get("version"):
                bad("공식 릴리스 주소, sha256, version이 필요함")
        elif kind != "store" or not STORE.fullmatch(p.get("url") or "") or not p.get("version"):
            bad("설치 유형이나 주소가 올바르지 않음")
    seen = set()
    for e in data["events"]:
        if e["id"] in seen or not re.fullmatch(r"[a-z0-9-]{1,80}", e["id"]):
            out.append(f"{e['id']}: 알림 id가 겹치거나 형식이 다름")
        seen.add(e["id"])
        if e["project"] not in ids or e["stage"] not in ("trial", "final") or not e["line"] or not e["proof"]:
            out.append(f"{e['id']}: 알림 내용이 부족함")
        if (e["stage"] == "trial") != bool(e["left"]):
            out.append(f"{e['id']}: 안 된 것이 있으면 시험판, 없으면 완료여야 함")
        if not e["checked"] <= e["at"] < e["until"]:
            out.append(f"{e['id']}: 시각의 순서가 맞지 않음")
    return out


def fetch(url):
    """No redirect to another place is accepted silently: the final address comes back too."""
    with urllib.request.urlopen(urllib.request.Request(url, headers={"Cache-Control": "no-cache"}), timeout=30) as answer:
        return answer.read(), answer.geturl()


def check(p, get=fetch, root=ROOT):
    """The version that is really deployed. Refused when the phone could not install it."""
    if p["kind"] == "soon":
        raise Refused("아직 배포하지 않은 앱임")
    try:
        if p["kind"] == "file":
            body, _ = get(p["url"])
            if hashlib.sha256(body).hexdigest() != p["sha256"]:
                raise Refused("받은 파일의 SHA-256이 다름")
            return p["version"]
        if p["kind"] == "store":
            get(p["url"])
            return p["version"]
        base = SITE + p["path"]
        body, final = get(base)
        if final != base:
            raise Refused(f"다른 주소로 이동함: {final}")
        found, here = VERSION.search(body.decode()), VERSION.search((root / "docs" / p["path"] / "index.html").read_text(encoding="utf-8"))
        if not found or not here or found[0] != here[0]:
            raise Refused(f"배포된 버전({found and found[0]})이 저장소({here and here[0]})와 다름. 배포가 끝난 뒤 다시 실행")
        if p["kind"] == "pwa":
            manifest = json.loads(get(base + "manifest.webmanifest")[0])
            sizes = {i["sizes"] for i in manifest["icons"] if "any" in i.get("purpose", "any")}
            if manifest.get("display") != "standalone" or not {"192x192", "512x512"} <= sizes:
                raise Refused("설치 조건(standalone, 192·512 아이콘)이 부족함")
            for icon in manifest["icons"]:
                if not get(base + icon["src"])[0].startswith(b"\x89PNG"):
                    raise Refused(f"아이콘이 없음: {icon['src']}")
            if found[0] not in get(base + "sw.js")[0].decode():
                raise Refused("서비스 워커의 버전이 화면과 다름")
        return found[0]
    except OSError as err:
        raise Refused(f"열지 못함: {err}") from err


def github(path):
    done = subprocess.run(["gh", "api", f"repos/{REPO}/{path}"], capture_output=True, text=True, check=False)
    if done.returncode:
        raise Refused(f"GitHub에서 확인하지 못함: {path}")
    return json.loads(done.stdout)


def proof(pr, confirmed, stage, ask=github):
    """A merged pull request whose tests passed. The final stage also needs words from outside this session."""
    pull = ask(f"pulls/{pr}")
    if not pull.get("merged_at"):
        raise Refused(f"PR #{pr}이 병합되지 않음")
    runs = ask(f"commits/{pull['head']['sha']}/check-runs")["check_runs"]
    good = [r for r in runs if r["name"] == "verify" and r["conclusion"] == "success"]
    if not good:
        raise Refused(f"PR #{pr}의 검증이 성공하지 않음")
    out = {"pr": pull["html_url"], "run": good[0]["html_url"]}
    if stage == "final":
        found = COMMENT.fullmatch(confirmed or "")
        if not found:
            raise Refused("완료 알림에는 결과를 확인한 사용자나 GPT의 댓글 주소(--confirmed)가 필요함. 없으면 시험판으로 보냄")
        comment = ask(f"issues/comments/{found[1]}")
        if comment["user"]["login"] != REPO.split("/", maxsplit=1)[0] or "Generated by [Claude Code]" in comment["body"]:
            raise Refused("Claude가 쓴 글은 완료의 확인이 아님")
        out["confirmed"] = confirmed
    return out


def announce(data, name, stage, line, left, version, evidence, now):
    p = next(p for p in data["projects"] if p["id"] == name)
    left = left or ([] if stage == "final" else p["left"])
    if stage == "final" and left:
        raise Refused("안 된 것이 있으면 완료로 알리지 않음")
    key = re.sub(r"[^a-z0-9-]", "-", f"{name}-{version}-{stage}".lower())
    if any(e["id"] == key for e in data["events"]):
        raise Refused(f"이미 등록한 알림임: {key}")
    if not 1 <= len(line) <= 80 or "\n" in line:
        raise Refused("한 줄 결과는 80자까지")
    at = now.strftime("%Y-%m-%dT%H:%M:%SZ")
    p["state"], p["left"] = stage, left
    data["events"].append({"id": key, "project": name, "version": version, "stage": stage, "update": any(e["project"] == name for e in data["events"]),
                           "line": line, "left": left, "checked": at, "at": at, "until": (now + datetime.timedelta(days=DAYS)).strftime("%Y-%m-%dT%H:%M:%SZ"),
                           "proof": evidence})
    return key


def write(data):
    row = lambda item: "    " + json.dumps(item, ensure_ascii=False)  # noqa: E731
    block = lambda items: "[\n" + ",\n".join(map(row, items)) + "\n  ]" if items else "[]"  # noqa: E731
    LIST.write_text(f'{{\n  "schema": 1,\n  "projects": {block(data["projects"])},\n  "events": {block(data["events"])}\n}}\n', encoding="utf-8")


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="action", required=True)
    sub.add_parser("check").add_argument("project", nargs="?")
    tell = sub.add_parser("announce")
    tell.add_argument("project")
    tell.add_argument("--stage", required=True, choices=("trial", "final"))
    tell.add_argument("--line", required=True)
    tell.add_argument("--pr", required=True, type=int)
    tell.add_argument("--left", action="append", default=[])
    tell.add_argument("--confirmed")
    args = parser.parse_args(argv)
    data = json.loads(LIST.read_text(encoding="utf-8"))
    failed = problems(data)
    chosen = [p for p in data["projects"] if args.project in (None, p["id"])]
    if not chosen:
        failed.append(f"등록되지 않은 프로젝트: {args.project}")
    try:
        if args.action == "announce" and not failed:
            version = check(chosen[0])
            key = announce(data, args.project, args.stage, args.line, args.left, version, proof(args.pr, args.confirmed, args.stage),
                           datetime.datetime.now(datetime.timezone.utc))
            write(data)
            print(f"{key}\nmain에 병합되어 배포되면 발송됩니다. 설치 화면: {SITE}install/?p={args.project}&e={key}")
        elif not failed:
            for p in chosen:
                if p["kind"] == "soon" and not args.project:
                    print(f"준비 중 {p['id']}")
                    continue
                try:
                    print(f"정상 {p['id']} {check(p)}")
                except Refused as err:
                    failed.append(f"{p['id']}: {err}")
    except Refused as err:
        failed.append(str(err))
    for text in failed:
        print(f"거부: {text}", file=sys.stderr)
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
