#!/usr/bin/env python3
"""The user's final approved designs: which one is current, and is this file really it. See docs/approved-assets.md.

approved.py find 낱말 ...      current version first, earlier versions and drafts apart
approved.py verify 파일        is this file a current approved original
approved.py add ...           register a version the user approved (or --draft)
approved.py got ID 파일        the original arrived: check its hash and keep it
approved.py check             is the list itself sound
"""
import argparse
import datetime
import hashlib
import json
import pathlib
import re
import shutil
import sys

ROOT = pathlib.Path(__file__).resolve().parents[1]
LIST = ROOT / "design" / "approved.json"
STATES = ("approved", "superseded", "draft")
FIELDS = ("id", "project", "asset", "version", "state", "approved_on", "evidence", "describe",
          "source", "sha256", "file", "value", "replaces")
SHA = re.compile(r"[0-9a-f]{64}")
SLUG = re.compile(r"[a-z0-9-]+")


class Refused(Exception):
    pass


def load(path=None):
    return json.loads((path or LIST).read_text(encoding="utf-8"))


def digest(path):
    return hashlib.sha256(pathlib.Path(path).read_bytes()).hexdigest()


def problems(items, root=ROOT):
    """Everything that would let a session take the wrong picture for the approved one."""
    found, groups = [], {}
    for item in items:
        name = item.get("id", "?")
        if set(item) != set(FIELDS):
            found.append(f"{name}: 항목이 빠졌거나 남습니다 {sorted(set(item) ^ set(FIELDS))}")
            continue
        if item["state"] not in STATES:
            found.append(f"{name}: 상태는 {', '.join(STATES)} 중 하나입니다")
        if item["id"] != f"{item['project']}/{item['asset']}@{item['version']}":
            found.append(f"{name}: ID가 프로젝트/자산@버전과 다릅니다")
        if item["state"] != "draft" and not (item["approved_on"] and item["evidence"]):
            found.append(f"{name}: 승인 날짜와 근거가 필요합니다")
        if item["sha256"] is not None and not SHA.fullmatch(item["sha256"]):
            found.append(f"{name}: sha256 형식이 아닙니다")
        if item["file"]:
            path = root / item["file"]
            if not path.is_file():
                found.append(f"{name}: {item['file']}이 없습니다")
            elif digest(path) != item["sha256"]:
                found.append(f"{name}: {item['file']}이 승인된 원본과 다릅니다")
        groups.setdefault((item["project"], item["asset"]), []).append(item)
    for (project, asset), group in groups.items():
        name = f"{project}/{asset}"
        if [i["version"] for i in group] != list(range(1, len(group) + 1)):
            found.append(f"{name}: 버전이 1부터 이어지지 않습니다. 이전 승인본을 지우지 마세요")
        final = [i for i in group if i["state"] != "draft"]
        if final and [i["state"] for i in final] != ["superseded"] * (len(final) - 1) + ["approved"]:
            found.append(f"{name}: 마지막 승인본 하나만 approved여야 합니다")
        before = None
        for item in final:
            if item["replaces"] != before:
                found.append(f"{item['id']}: replaces는 {before}이어야 합니다")
            before = item["id"]
    return found


def save(items, root=ROOT, path=None):
    wrong = problems(items, root)
    if wrong:
        raise Refused("; ".join(wrong))
    (path or LIST).write_text(json.dumps(items, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def original(item):
    if item["value"] is not None:
        return "글자 값 자체가 원본입니다"
    if item["file"]:
        return "저장소에 있음"
    if "drive.google.com/file/d/" in (item["source"] or ""):
        return "Google Drive에 있음(source). 내려받아 verify로 대조하고, 공개해도 되는 자산이면 got으로 보관하세요"
    return "미확보. 비슷하게 만들거나 이전 버전으로 대신하지 말고 docs/approved-assets.md의 복구 순서를 따르세요"


def find(items, words):
    def text(item):
        return re.sub(r"[\s_-]+", "", " ".join(str(item[k]) for k in ("id", "describe", "value"))).lower()
    wanted = [re.sub(r"[\s_-]+", "", w).lower() for w in words]
    hits = [i for i in items if all(w in text(i) for w in wanted)]
    # A word may only fit an old version. The answer must still lead with what is current now.
    names = {(i["project"], i["asset"]) for i in hits}
    group = [i for i in items if (i["project"], i["asset"]) in names]
    return {"current": [{**i, "original": original(i)} for i in group if i["state"] == "approved"],
            "do_not_use": [{k: i[k] for k in ("id", "state", "describe", "sha256")}
                           for i in group if i["state"] != "approved"]}


def verify(items, path):
    """(ok, answer) for a file. Only an exact copy of a current approved original is ok."""
    sha = digest(path)
    same = [i for i in items if i["sha256"] == sha]
    current = [i["id"] for i in same if i["state"] == "approved"]
    if current:
        return True, {"decision": "approved", "ids": current, "sha256": sha}
    if same:
        return False, {"decision": same[-1]["state"], "ids": [i["id"] for i in same], "sha256": sha,
                       "use": [i["id"] for i in items if i["state"] == "approved"
                               and (i["project"], i["asset"]) in {(s["project"], s["asset"]) for s in same}]}
    return False, {"decision": "unknown", "sha256": sha, "reason": "등록된 원본이 아닙니다. 모양이 비슷해도 쓰지 않습니다"}


def add(items, project, asset, describe, source=None, sha256=None, value=None, approved_on=None, evidence=None, draft=False):
    if not (SLUG.fullmatch(project) and SLUG.fullmatch(asset)):
        raise Refused("project와 asset은 영어 소문자, 숫자, 하이픈으로 적습니다")
    if not (source or value):
        raise Refused("원본 위치(source)나 글자 값(value)이 필요합니다")
    if not draft and not (approved_on and evidence):
        raise Refused("사용자가 승인한 날짜와 근거 링크가 없으면 --draft로만 등록합니다")
    if approved_on:
        datetime.date.fromisoformat(approved_on)
    group = [i for i in items if (i["project"], i["asset"]) == (project, asset)]
    now = next((i for i in group if i["state"] == "approved"), None)
    if now and not draft:
        if approved_on < now["approved_on"]:
            raise Refused(f"{now['id']}의 승인({now['approved_on']})이 더 최신입니다")
        if (sha256, value) == (now["sha256"], now["value"]) and (sha256 or value):
            raise Refused(f"이미 {now['id']}로 등록돼 있습니다")
        now["state"] = "superseded"
    item = {"id": f"{project}/{asset}@{len(group) + 1}", "project": project, "asset": asset, "version": len(group) + 1,
            "state": "draft" if draft else "approved", "approved_on": approved_on, "evidence": evidence,
            "describe": describe, "source": source, "sha256": sha256 and sha256.lower(), "file": None, "value": value,
            "replaces": now["id"] if now and not draft else None}
    items.append(item)
    return item


def got(items, name, path, root=ROOT):
    item = next((i for i in items if i["id"] == name), None)
    if not item:
        raise Refused(f"{name}이 목록에 없습니다")
    if item["sha256"] is None:
        raise Refused("승인 때 기록한 해시가 없어 원본인지 확인할 수 없습니다. 해시를 먼저 GPT에게 확인하세요")
    if digest(path) != item["sha256"]:
        raise Refused(f"해시가 다릅니다. 승인된 원본이 아닙니다: {digest(path)}")
    target = root / "design" / "approved" / f"{item['project']}-{item['asset']}-{item['version']}{pathlib.Path(path).suffix.lower()}"
    target.parent.mkdir(parents=True, exist_ok=True)
    if pathlib.Path(path).resolve() != target.resolve():
        shutil.copyfile(path, target)
    item["file"] = target.relative_to(root).as_posix()
    return item


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("find").add_argument("words", nargs="*")
    sub.add_parser("verify").add_argument("path")
    sub.add_parser("check")
    new = sub.add_parser("add")
    for name in ("project", "asset", "describe"):
        new.add_argument(f"--{name}", required=True)
    for name in ("source", "sha256", "value", "evidence"):
        new.add_argument(f"--{name}")
    new.add_argument("--approved-on", help="YYYY-MM-DD")
    new.add_argument("--draft", action="store_true")
    keep = sub.add_parser("got")
    keep.add_argument("id")
    keep.add_argument("path")
    args = vars(parser.parse_args(argv))
    command, items, code = args.pop("command"), load(), 0
    try:
        if command == "find":
            answer = find(items, args["words"])
            code = 0 if answer["current"] else 3
        elif command == "verify":
            ok, answer = verify(items, args["path"])
            code = 0 if ok else 4
        elif command == "check":
            answer = {"problems": problems(items)}
            code = 1 if answer["problems"] else 0
        else:
            answer = add(items, **args) if command == "add" else got(items, args["id"], args["path"])
            save(items)
    except (Refused, ValueError, OSError) as error:
        sys.exit(f"거부: {error}")
    print(json.dumps(answer, ensure_ascii=False, indent=2))
    return code


if __name__ == "__main__":
    sys.exit(main())
