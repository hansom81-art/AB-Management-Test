#!/usr/bin/env python3
"""Takes an approval that the user gave in DESIGN STUDIO and applies it (#250). See docs/design-studio.md.

design_studio.py take 이슈번호    makes the same picture again from the issue, compares its SHA-256, registers it as the
                                current version and replaces the app's icons. Refuses, and changes nothing, if anything differs.
design_studio.py make ID '{"wordmark":{"dy":10}}' 결과.png     the same edit without the screen, as a draft
design_studio.py copy ID         the PNG copy of a WebP original, for "pixels" in design/regions.json
"""
import argparse
import datetime
import json
import pathlib
import re
import subprocess
import sys
import tempfile

import approved

ROOT = pathlib.Path(__file__).resolve().parents[1]
APPS = {"nexus": "docs/dashboard", "ab-workspace": "docs/workspace", "bch": "docs/archive"}
Refused = approved.Refused


def order(body):
    """The one block that the screen wrote. Everything else in the issue is only text for people."""
    blocks = re.findall(r"^```json\s*\n(.*?)\n```", (body or "").replace("\r\n", "\n"), re.M | re.S)
    if len(blocks) != 1:
        raise Refused("이슈에 DESIGN STUDIO의 기록이 없거나 여러 개입니다")
    found = json.loads(blocks[0])
    if not isinstance(found, dict) or set(found) - {"areas"} != {"v", "parent", "parent_sha256", "recipe", "sha256"} or found["v"] != 1 or not isinstance(found["recipe"], dict) \
            or not isinstance(found.get("areas", {}), dict):
        raise Refused("DESIGN STUDIO의 기록 형식이 아닙니다")
    return found


def make(items, name, recipe, out, root=ROOT, areas=None):
    item = next((i for i in items if i["id"] == name), None)
    if not item or item["state"] != "approved":
        raise Refused(f"{name}은 현재 승인본이 아닙니다. 새 승인본에서 다시 고쳐야 합니다")
    if not item["file"] or approved.digest(root / item["file"]) != item["sha256"]:
        raise Refused("원본 파일이 없거나 승인된 것과 다릅니다")
    done = subprocess.run(["node", str(root / "scripts" / "design_render.mjs"), str(root / item["file"]), json.dumps(recipe), str(out), json.dumps(areas or {})],
                          capture_output=True, text=True, timeout=120)
    if done.returncode:
        raise Refused(done.stderr.strip().removeprefix("거부: ")[:500])
    return item, json.loads(done.stdout)


def take(items, number, root=ROOT, read=None):
    """Registers exactly what was approved. The approval itself is read by approved.py: only the user's or GPT's words count."""
    issue = (read or approved.github)(f"issues/{number}")
    wish = order(issue["body"])
    with tempfile.TemporaryDirectory() as folder:
        out = pathlib.Path(folder) / "result.png"
        areas = wish.get("areas", {})
        parent, made = make(items, wish["parent"], wish["recipe"], out, root, areas)
        if wish["parent_sha256"] != parent["sha256"] or made["sha256"] != wish["sha256"]:
            raise Refused(f"다시 만든 결과가 승인한 것과 다릅니다. 승인 {wish['sha256']}, 지금 {made['sha256']}")
        link = f"https://github.com/{approved.REPO}/issues/{number}"
        written = datetime.datetime.fromisoformat(issue["created_at"].replace("Z", "+00:00"))
        item = approved.add(items, parent["project"], parent["asset"], f"{parent['describe']}. 바꾼 것: {json.dumps(made['recipe'], ensure_ascii=False)}",
                            source=f"승인본 {parent['id']}에서 DESIGN STUDIO로 만듦 (#{number})", sha256=made["sha256"], evidence=link, draft=True,
                            parent=parent["id"], edit={"recipe": made["recipe"], **({"areas": areas} if areas else {})})
        approved.got(items, item["id"], out, root)
        try:
            approved.approve(items, item["id"], (written + datetime.timedelta(hours=9)).date().isoformat(), link, root, read)
        except Refused:
            (root / item["file"]).unlink()
            raise
    return item, made


def icons(item, made, root=ROOT):
    """The command of docs/brand.md, with the box of the artwork as it is now."""
    app = APPS.get(item["project"])
    if item["asset"] != "logo" or not app:
        return None
    names = [int(n) for n in re.findall(r"icons/[a-z]+-(\d+)-192\.png", (root / app / "manifest.webmanifest").read_text())]
    prefix = re.search(r"icons/([a-z]+)-\d+-192\.png", (root / app / "manifest.webmanifest").read_text())[1]

    def around(box, by):
        return ",".join(str(v) for v in (max(0, box[0] - by), max(0, box[1] - by), box[2] + by, box[3] + by))
    command = [sys.executable, str(root / "scripts" / "brand_assets.py"), str(root / item["file"]), "--app", str(root / app), "--name", f"{prefix}-{max(names) + 1}"]
    cut = made["entry"].get("cut")
    if cut:  # nothing in this logo can move, so it is cut as the original was
        return [command + ["--box", ",".join(map(str, cut["box"]))] + (["--round"] if cut.get("round") else [])]
    # A narrow margin where a wide one would leave the plain ground (a rounded card), or, for the small icon of the symbol alone, meet other artwork.
    smalls = [["--small", around(made["boxes"][made["icon"]], by)] for by in (4, 2, 1)] if made["icon"] else [[]]
    return [command + ["--box", around(made["union"], by)] + small for by in (9, 2) for small in smalls]


def replace_icons(commands):
    """The first command that fits. One that does not is refused before it writes anything."""
    for command in commands:
        done = subprocess.run(command, capture_output=True, text=True)
        if not done.returncode:
            return
    raise Refused(f"아이콘을 바꾸지 못했습니다: {done.stderr.strip()[-400:]}")


def register(entry, name, path=None):
    """The parts of the new version, so that the next edit can begin from it."""
    path = path or ROOT / "design" / "regions.json"
    book = json.loads(path.read_text(encoding="utf-8"))
    book[name] = entry
    path.write_text(json.dumps(book, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")


def copy(items, name, root=ROOT):
    """A WebP original as PNG, pixel for pixel. Programs decode a lossy file differently; the approval needs the same pixels everywhere."""
    from PIL import Image  # only here: Pillow is needed once for each such original
    item = next((i for i in items if i["id"] == name), None)
    if not item or not item["file"] or approved.digest(root / item["file"]) != item["sha256"]:
        raise Refused("원본 파일이 없거나 승인된 것과 다릅니다")
    target = root / "design" / "editable" / f"{pathlib.Path(item['file']).stem}.png"
    target.parent.mkdir(exist_ok=True)
    with Image.open(root / item["file"]) as opened:
        opened.convert("RGB").save(target, optimize=True, icc_profile=None)
    return {"file": target.relative_to(root).as_posix(), "sha256": approved.digest(target)}


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("take").add_argument("issue", type=int)
    sub.add_parser("copy").add_argument("id")
    one = sub.add_parser("make")
    one.add_argument("id")
    one.add_argument("recipe", type=json.loads)
    one.add_argument("out", type=pathlib.Path)
    args = parser.parse_args(argv)
    items = approved.load()
    try:
        if args.command == "copy":
            print(json.dumps(copy(items, args.id)))
            return 0
        if args.command == "make":
            made = make(items, args.id, args.recipe, args.out)[1]
            print(json.dumps({k: made[k] for k in ("sha256", "recipe", "inside", "outside", "boxes")}, ensure_ascii=False))
            return 0
        item, made = take(items, args.issue)
        approved.save(items)
        register(made["entry"], item["id"])
        commands = icons(item, made)
        if commands:
            try:
                replace_icons(commands)
            except Refused as error:
                raise Refused(f"{item['id']}로 등록했지만 {error}") from None
    except (Refused, ValueError, OSError) as error:
        sys.exit(f"거부: {error}")
    print(json.dumps({"id": item["id"], "file": item["file"], "sha256": item["sha256"], "icons": bool(commands),
                      "next": "docs/design-studio.md의 '화면에서 온 승인' 3번부터 이어서 하세요"}, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
