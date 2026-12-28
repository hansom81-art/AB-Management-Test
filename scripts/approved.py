#!/usr/bin/env python3
"""DESIGN VAULT, the user's final approved designs: which one is current, and is this file really it. See docs/approved-assets.md.

approved.py find 낱말 ...      current version first, earlier versions and drafts apart
approved.py open 낱말 ...      the one checked file that may be shown or used, or a refusal
approved.py drafts 낱말 ...    drafts of the current version, checked, never called approved
approved.py approve ID ...    the user approved this draft: reads the approval, then it becomes the current version
approved.py verify 파일        is this file a current approved original (--as ID: of exactly this one)
approved.py add ...           register a version the user approved (or --draft); reads the approval itself
approved.py kept ID 파일 --drive 파일ID   the copy in the private vault was downloaded again and is the original
approved.py got ID 파일        the original may be public: check its hash and keep it here too
approved.py audit             can the approval of every current version still be read
approved.py check             is the list itself sound
"""
import argparse
import datetime
import hashlib
import json
import pathlib
import re
import shutil
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parents[1]
LIST = ROOT / "design" / "approved.json"
WANTED = ROOT / "design" / "wanted.json"  # the original of what was asked for, or approved most recently, is not here
REPO = "hansom81-art/AB-Management-Test"
OWNER = REPO.split("/")[0]
STATES = ("approved", "superseded", "draft")
FIELDS = ("id", "project", "asset", "version", "state", "approved_on", "evidence", "describe",
          "source", "sha256", "file", "value", "replaces", "covers", "vault", "checked_on", "parent", "edit")
FOLDER = {True: "design/drafts/", False: "design/approved/"}  # is it a draft
SHA = re.compile(r"[0-9a-f]{64}")
SLUG = re.compile(r"[a-z0-9-]+")
DRIVE = re.compile(r"[\w-]{20,}")
SET = re.compile(r"합본|세트|모음|\d+종|(?:두|세|네)가지|bundle|trio")  # one picture with several brands is asked for
NOISE = re.compile(r"(?:최종|최신|현재|승인|승인본|승인한|확정|원본|파일|이미지|final|approved|latest)")
NOT_YET = re.compile(r"미승인|비승인|승인\s*(?:전|대기|요청|필요|여부|안)|승인(?:하지|되지|받지)")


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
        if item["covers"] is not None and len(set(item["covers"])) < 2:
            found.append(f"{name}: 합본의 covers에는 브랜드가 둘 이상 필요합니다")
        if item["vault"] and not (DRIVE.fullmatch(item["vault"]) and item["sha256"] and item["checked_on"]):
            found.append(f"{name}: 보관함 파일은 ID, 해시, 확인한 날짜가 모두 있어야 합니다")
        if item["file"] and not item["file"].startswith(FOLDER[item["state"] == "draft"]):
            found.append(f"{name}: 시안은 {FOLDER[True]}, 승인본은 {FOLDER[False]}에 둡니다")
        parent = next((i for i in items if i.get("id") == item["parent"]), None)
        if item["parent"] and not (parent and parent.get("sha256") and parent["sha256"] != item["sha256"]
                                   and (parent["project"], parent["asset"]) == (item["project"], item["asset"])):
            found.append(f"{name}: parent는 같은 자산의 다른 원본이어야 합니다")
        if item["edit"] is not None and not (item["parent"] and set(item["edit"]) in ({"regions", "color"}, {"recipe"}, {"recipe", "areas"})):
            found.append(f"{name}: edit에는 원본(parent)과 regions, color(또는 DESIGN STUDIO의 recipe)가 필요합니다")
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
    if item["vault"]:
        return "비공개 보관함에 있음(vault). 내려받아 verify --as로 대조한 뒤에만 쓰세요"
    if "drive.google.com/file/d/" in (item["source"] or ""):
        return "Google Drive에 있음(source). 내려받아 verify로 대조하고, 공개해도 되는 자산이면 got으로 보관하세요"
    return "미확보. 비슷하게 만들거나 이전 버전으로 대신하지 말고 docs/approved-assets.md의 복구 순서를 따르세요"


def flat(text):
    return re.sub(r"[\s_-]+", "", str(text)).lower()


def find(items, words, wanted=()):
    """Only what was asked for: a set of several brands never stands in for one logo, nor the other way round."""
    asked = [w for w in map(flat, words) if w and not NOISE.fullmatch(w)]
    whole = bool(SET.search("".join(asked)))

    def hit(item, keys):
        text = flat(" ".join(str(item[k]) for k in keys))
        return all(w in text for w in asked)
    # A word may only fit an old version. The answer must still lead with what is current now.
    names = {(i["project"], i["asset"]) for i in items if hit(i, ("id", "describe", "value"))}
    group = [i for i in items if (i["project"], i["asset"]) in names]
    now = [i for i in group if i["state"] == "approved"]
    current = [{**i, "original": original(i)} for i in now if bool(i["covers"]) == whole]
    missing = [w for w in wanted if hit(w, ("project", "asset", "describe"))]
    return {"current": current,
            "other_kind": [i["id"] for i in now if bool(i["covers"]) != whole],
            "missing": [w for w in missing if bool(w["covers"]) == whole or not current],
            "do_not_use": [{k: i[k] for k in ("id", "state", "describe", "sha256")}
                           for i in group if i["state"] != "approved"]}


def choose(items, words, wanted=(), root=ROOT):
    """(code, answer). A file is named only if it is the single current original and its bytes were checked just now."""
    answer = find(items, words, wanted)
    now, never = answer["current"], "다른 시안, 이전 버전, 비슷한 이미지를 대신 보여 주거나 쓰지 마세요"
    if not now:
        # Not in place of the set (#191): only the names under which its brands were approved one by one.
        single = [i["id"] for w in answer["missing"] for i in items
                  if i["state"] == "approved" and i["asset"] == "logo" and not i["covers"] and i["project"] in (w["covers"] or ())]
        return 3, {"decision": "missing", "missing": answer["missing"], "rule": never,
                   **({"approved_separately": single, "next": "합본은 미확보라고 답하고, 따로 승인된 로고는 하나씩 open으로 여세요"} if single else {})}
    names = {(i["project"], i["asset"]) for i in now}
    newer = [w for w in answer["missing"] if (w["project"], w["asset"]) in names]
    if newer and len(names) == 1:  # the user approved a later version (#244): the registered one is no longer the final one
        return 3, {"decision": "newer_missing", "in_use": now[0]["id"], "missing": newer, "rule": never}
    if len(now) + len(answer["missing"]) > 1:
        return 3, {"decision": "ambiguous", "ids": [i["id"] for i in now], "missing": answer["missing"], "rule": "하나로 좁혀 다시 찾으세요"}
    item = now[0]
    facts = {k: item[k] for k in ("id", "approved_on", "evidence", "sha256")}
    if item["value"] is not None:
        return 0, {"decision": "approved", **facts, "value": item["value"]}
    if item["file"]:
        path = root / item["file"]
        if path.is_file() and digest(path) == item["sha256"]:
            return 0, {"decision": "approved", **facts, "path": str(path)}
        return 4, {"decision": "mismatch", **facts, "rule": never}
    if item["vault"]:
        return 5, {"decision": "download", **facts, "vault": item["vault"],
                   "next": f"내려받은 뒤 approved.py verify --as {item['id']} 파일. 종료 코드 0일 때만 쓰세요", "rule": never}
    return 3, {"decision": "no_original", **facts, "original": item["original"], "rule": never}


def drafts(items, words, root=ROOT):
    """(code, answer). Drafts made from the current original. One made from an older version is out of date."""
    asked = [w for w in map(flat, words) if w and not NOISE.fullmatch(w) and w not in ("시안", "초안", "draft")]
    now = {i["id"] for i in items if i["state"] == "approved"}
    good, bad = [], []
    for item in reversed(items):
        if item["state"] != "draft" or not all(w in flat(f"{item['id']} {item['describe']}") for w in asked):
            continue
        path = root / item["file"] if item["file"] else None
        why = ("오래된 시안. 지금 승인본으로 만든 것이 아님" if item["parent"] not in now else
               "시안 파일이 저장소에 없음" if not (path and path.is_file()) else
               "시안 파일이 등록된 것과 다름" if digest(path) != item["sha256"] else None)
        facts = {k: item[k] for k in ("id", "describe", "sha256", "parent", "edit")}
        if why:
            bad.append({"id": item["id"], "reason": why})
        else:
            good.append({**facts, "path": str(path)})
    return (0 if good else 3), {"decision": "draft" if good else "missing", "drafts": good, "refused": bad,
                                "rule": "승인 전 시안입니다. 최종본이라고 부르거나 앱에 쓰지 마세요"}


def approve(items, name, approved_on, evidence, root=ROOT, read=None):
    """The draft itself becomes current. The words of the approval must name this very file."""
    item = next((i for i in items if i["id"] == name), None)
    if not item or item["state"] != "draft":
        raise Refused(f"{name}은 시안이 아닙니다")
    now = next((i for i in items if i["state"] == "approved" and (i["project"], i["asset"]) == (item["project"], item["asset"])), None)
    if now and (item["parent"] != now["id"] or now["version"] > item["version"]):
        raise Refused(f"오래된 시안입니다. 현재 승인본 {now['id']}에서 만든 시안만 승인할 수 있습니다")
    if not item["file"] or digest(root / item["file"]) != item["sha256"]:
        raise Refused("시안 파일이 없거나 등록된 것과 다릅니다")
    approval({**item, "approved_on": approved_on, "evidence": evidence}, read or github, named=True)
    if now:
        now["state"] = "superseded"
    old = root / item["file"]
    item.update(state="approved", approved_on=approved_on, evidence=evidence, replaces=now["id"] if now else None)
    got(items, name, old, root)
    old.unlink()
    return item


def github(path):
    done = subprocess.run(["gh", "api", f"repos/{REPO}/{path}"], capture_output=True, text=True, timeout=60)
    if done.returncode:
        raise Refused(f"승인 근거를 읽지 못했습니다: {done.stderr.strip()[:200]}")
    return json.loads(done.stdout)


def approval(item, read=github, named=False):
    """Reads the approval itself. Raises Refused unless the user or GPT wrote it, on that day, about this very file."""
    link = re.fullmatch(rf"https://github\.com/{REPO}/(?:issues|pull)/(\d+)(?:#issuecomment-(\d+))?", item["evidence"] or "")
    if not link:
        raise Refused("근거는 이 저장소의 이슈나 댓글 링크여야 합니다")
    number, comment = link.groups()

    def trusted(raw):  # what Claude wrote, or a workflow, is a report and never an approval
        return raw["user"]["login"] == OWNER and (raw.get("performed_via_github_app") or {}).get("slug") != "claude"
    issue = read(f"issues/{number}")
    proof = read(f"issues/comments/{comment}") if comment else issue
    text = f"{proof.get('title') or ''}\n{proof['body'] or ''}"
    if comment and not proof["issue_url"].endswith(f"/issues/{number}"):
        raise Refused("그 이슈의 댓글이 아닙니다")
    if not trusted(proof):
        raise Refused("사용자나 GPT가 쓴 글이 아닙니다. Claude의 보고는 승인 근거가 아닙니다")
    if not re.search("승인|확정", NOT_YET.sub("", text)):
        raise Refused("그 글에 승인했다는 말이 없습니다")
    written = datetime.datetime.fromisoformat(proof["created_at"].replace("Z", "+00:00"))
    day = (written + datetime.timedelta(hours=9)).date().isoformat()  # the user's day (Seoul)
    if item["approved_on"] != day and not (item["approved_on"] < day and item["approved_on"] in text):
        raise Refused(f"승인 날짜가 근거와 다릅니다(근거를 쓴 날 {day}). 파일을 만든 시각은 승인 날짜가 아닙니다")
    marks = [m for m in (item["sha256"], item["value"], *re.findall(r"/file/d/([\w-]+)", item["source"] or "")) if m]
    if not marks:
        return "글로 된 승인. 원본 파일 없음"
    if named and item["sha256"] not in text:
        raise Refused("승인한 글 자체에 이 시안의 SHA-256이 있어야 합니다. 어느 시안을 승인했는지 분명해야 합니다")
    texts, page = [text, *([issue["body"] or ""] if trusted(issue) else [])], 1
    while not any(m in t for m in marks for t in texts):
        more = read(f"issues/{number}/comments?per_page=100&page={page}")
        texts = [c["body"] or "" for c in more if trusted(c)]
        page += 1
        if len(more) < 100 and not any(m in t for m in marks for t in texts):
            raise Refused("승인한 글이 어느 파일인지 말하지 않습니다. 해시나 Drive 링크가 승인한 이슈에 있어야 합니다")
    return "승인한 글이 이 파일을 가리킴"


def verify(items, path, name=None):
    """(ok, answer) for a file. Only an exact copy of a current approved original is ok, and with a name only of that one."""
    sha = digest(path)
    if name and not any(i["id"] == name for i in items):
        raise Refused(f"{name}이 목록에 없습니다")
    same = [i for i in items if i["sha256"] == sha]
    current = [i["id"] for i in same if i["state"] == "approved"]
    if current and name and name not in current:
        return False, {"decision": "other", "ids": current, "sha256": sha, "reason": f"승인본이지만 {name}이 아닙니다"}
    if current:
        return True, {"decision": "approved", "ids": current, "sha256": sha}
    if same:
        return False, {"decision": same[-1]["state"], "ids": [i["id"] for i in same], "sha256": sha,
                       "use": [i["id"] for i in items if i["state"] == "approved"
                               and (i["project"], i["asset"]) in {(s["project"], s["asset"]) for s in same}]}
    return False, {"decision": "unknown", "sha256": sha, "reason": "등록된 원본이 아닙니다. 모양이 비슷해도 쓰지 않습니다"}


def add(items, project, asset, describe, source=None, sha256=None, value=None, approved_on=None, evidence=None, draft=False, covers=None, parent=None, edit=None):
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
            "replaces": now["id"] if now and not draft else None, "covers": covers, "vault": None, "checked_on": None,
            "parent": parent, "edit": edit}
    items.append(item)
    return item


def exact(items, name, path):
    item = next((i for i in items if i["id"] == name), None)
    if not item:
        raise Refused(f"{name}이 목록에 없습니다")
    if item["sha256"] is None:
        raise Refused("승인 때 기록한 해시가 없어 원본인지 확인할 수 없습니다. 해시를 먼저 GPT에게 확인하세요")
    if digest(path) != item["sha256"]:
        raise Refused(f"해시가 다릅니다. 승인된 원본이 아닙니다: {digest(path)}")
    return item


def got(items, name, path, root=ROOT):
    item = exact(items, name, path)
    target = root / FOLDER[item["state"] == "draft"] / f"{item['project']}-{item['asset']}-{item['version']}{pathlib.Path(path).suffix.lower()}"
    target.parent.mkdir(parents=True, exist_ok=True)
    if pathlib.Path(path).resolve() != target.resolve():
        shutil.copyfile(path, target)
    item["file"] = target.relative_to(root).as_posix()
    return item


def kept(items, name, path, drive, today=None):
    if not DRIVE.fullmatch(drive):
        raise Refused("Drive 파일 ID가 아닙니다")
    item = exact(items, name, path)
    seoul = datetime.timezone(datetime.timedelta(hours=9))
    item.update(vault=drive, checked_on=today or datetime.datetime.now(seoul).date().isoformat())
    return item


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("find").add_argument("words", nargs="*")
    sub.add_parser("open").add_argument("words", nargs="+")
    sub.add_parser("drafts").add_argument("words", nargs="*")
    yes = sub.add_parser("approve")
    yes.add_argument("id")
    yes.add_argument("--approved-on", required=True, help="YYYY-MM-DD")
    yes.add_argument("--evidence", required=True)
    look = sub.add_parser("verify")
    look.add_argument("path")
    look.add_argument("--as", dest="name", metavar="ID")
    sub.add_parser("check")
    sub.add_parser("audit")
    new = sub.add_parser("add")
    for name in ("project", "asset", "describe"):
        new.add_argument(f"--{name}", required=True)
    for name in ("source", "sha256", "value", "evidence"):
        new.add_argument(f"--{name}")
    new.add_argument("--approved-on", help="YYYY-MM-DD")
    new.add_argument("--draft", action="store_true")
    new.add_argument("--covers", type=lambda text: text.split(","), help="합본에 들어간 브랜드. 예: nexus,ab-workspace")
    new.add_argument("--parent", metavar="ID", help="시안의 바탕이 된 승인본")
    new.add_argument("--edit", type=json.loads, help='예: {"regions": ["crystal"], "color": "red"}')
    keep = sub.add_parser("got")
    keep.add_argument("id")
    keep.add_argument("path")
    vault = sub.add_parser("kept")
    vault.add_argument("id")
    vault.add_argument("path")
    vault.add_argument("--drive", required=True, metavar="파일ID")
    args = vars(parser.parse_args(argv))
    command, items, wanted, code = args.pop("command"), load(), load(WANTED), 0
    try:
        if command == "find":
            answer = find(items, args["words"], wanted)
            code = 0 if answer["current"] else 3
        elif command == "open":
            code, answer = choose(items, args["words"], wanted)
        elif command == "drafts":
            code, answer = drafts(items, args["words"])
        elif command == "approve":
            answer = approve(items, args["id"], args["approved_on"], args["evidence"])
            save(items)
        elif command == "audit":
            answer = {}
            for item in (i for i in items if i["state"] == "approved"):
                try:
                    answer[item["id"]] = approval(item)
                except Refused as error:
                    answer[item["id"]], code = f"거부: {error}", 1
        elif command == "verify":
            ok, answer = verify(items, args["path"], args["name"])
            code = 0 if ok else 4
        elif command == "check":
            answer = {"problems": problems(items)}
            code = 1 if answer["problems"] else 0
        elif command == "add":
            answer = add(items, **args)
            if not args["draft"]:
                approval(answer)
            save(items)
            left = [w for w in wanted if args["draft"] or (w["project"], w["asset"]) != (answer["project"], answer["asset"])]
            WANTED.write_text(json.dumps(left, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        else:
            answer = (got(items, args["id"], args["path"]) if command == "got"
                      else kept(items, args["id"], args["path"], args["drive"]))
            save(items)
    except (Refused, ValueError, OSError) as error:
        sys.exit(f"거부: {error}")
    print(json.dumps(answer, ensure_ascii=False, indent=2))
    return code


if __name__ == "__main__":
    sys.exit(main())
