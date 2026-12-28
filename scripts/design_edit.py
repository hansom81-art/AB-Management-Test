#!/usr/bin/env python3
"""Changes only the named part of an approved picture and proves that nothing else moved. See docs/design-studio.md.

design_edit.py recolor 원본.png --regions crystal,ring --color red --out 시안.png
design_edit.py guard   원본.png 결과.png --regions crystal,ring        exit 4 if one pixel outside the regions differs
design_edit.py compose 원본.png 생성본.png --regions crystal --out 시안.png   takes only the regions from a generated picture
design_edit.py compare 왼쪽.png 오른쪽.png --out 비교.png               both in one picture, for a chat
design_edit.py svg     원본.svg --layer ID --color "#c81e1e" --out 시안.svg

One file and only the standard library, so the same code runs here, in GitHub Actions and in ChatGPT's Python.
The original is only ever read. The list of regions is design/regions.json, or the file given with --map.
"""
import argparse
import colorsys
import hashlib
import json
import math
import pathlib
import re
import struct
import sys
import xml.etree.ElementTree as ET
import zlib

MAP = pathlib.Path(__file__).resolve().parents[1] / "design" / "regions.json"
MAGIC = b"\x89PNG\r\n\x1a\n"
# The middle hue of each colour, in degrees. The hues of the original keep a little of their distance around it.
COLORS = {"red": 2, "orange": 28, "yellow": 50, "green": 130, "cyan": 185, "blue": 215, "purple": 275, "pink": 325}
WORDS = {"빨강": "red", "빨간": "red", "붉게": "red", "붉은": "red", "주황": "orange", "노랑": "yellow", "초록": "green",
         "청록": "cyan", "파랑": "blue", "보라": "purple", "분홍": "pink"}
SPREAD = .25  # how much of the difference between two hues stays, so facets do not melt into one colour
DEPTH = .45  # how much darker a facet becomes whose own hue was a dark one, for the same reason


class Refused(Exception):
    pass


# --- PNG -------------------------------------------------------------------------------------------------------------

class Picture:
    def __init__(self, width, height, channels, data):
        self.width, self.height, self.channels, self.data = width, height, channels, data

    @property
    def size(self):
        return self.width, self.height


def decode(raw):
    if raw[:8] != MAGIC:
        raise Refused("PNG 파일이 아닙니다")
    at, packed, head = 8, [], None
    while at < len(raw):
        length, kind = struct.unpack(">I4s", raw[at:at + 8])
        body = raw[at + 8:at + 8 + length]
        if len(body) != length or raw[at + 8 + length:at + 12 + length] != struct.pack(">I", zlib.crc32(kind + body)):
            raise Refused("PNG 파일이 손상됐습니다")
        if kind == b"IHDR":
            head = struct.unpack(">IIBBBBB", body)
        elif kind == b"IDAT":
            packed.append(body)
        elif kind == b"tRNS":
            raise Refused("투명색을 따로 적은 PNG는 다루지 않습니다. RGBA로 저장한 원본이 필요합니다")
        elif kind == b"IEND":
            break
        at += 12 + length
    if not head or head[2] != 8 or head[3] not in (2, 6) or head[6]:
        raise Refused("8비트 RGB 또는 RGBA PNG만 다룹니다")
    width, height, channels = head[0], head[1], 3 if head[3] == 2 else 4
    stride, flat = width * channels, zlib.decompress(b"".join(packed))
    if len(flat) != (stride + 1) * height:
        raise Refused("PNG 파일의 크기가 맞지 않습니다")
    out, above = bytearray(), bytearray(stride)
    for y in range(height):
        start = y * (stride + 1)
        kind, line = flat[start], bytearray(flat[start + 1:start + 1 + stride])
        if kind == 1:
            for i in range(channels, stride):
                line[i] = (line[i] + line[i - channels]) & 255
        elif kind == 2:
            line = bytearray((a + b) & 255 for a, b in zip(line, above))
        elif kind == 3:
            for i in range(stride):
                line[i] = (line[i] + ((line[i - channels] if i >= channels else 0) + above[i] >> 1)) & 255
        elif kind == 4:
            for i in range(stride):
                a, b, c = (line[i - channels], above[i], above[i - channels]) if i >= channels else (0, above[i], 0)
                pa, pb, pc = abs(b - c), abs(a - c), abs(a + b - 2 * c)
                line[i] = (line[i] + (a if pa <= pb and pa <= pc else b if pb <= pc else c)) & 255
        elif kind:
            raise Refused("PNG 파일이 손상됐습니다")
        out += line
        above = line
    return Picture(width, height, channels, out)


def encode(picture):
    stride = picture.width * picture.channels
    flat, above = bytearray(), bytes(stride)
    for y in range(picture.height):
        line = picture.data[y * stride:(y + 1) * stride]
        flat.append(2)
        flat += bytes((a - b) & 255 for a, b in zip(line, above))
        above = line

    def chunk(kind, body):
        return struct.pack(">I", len(body)) + kind + body + struct.pack(">I", zlib.crc32(kind + body))
    head = struct.pack(">IIBBBBB", picture.width, picture.height, 8, 2 if picture.channels == 3 else 6, 0, 0, 0)
    return MAGIC + chunk(b"IHDR", head) + chunk(b"IDAT", zlib.compress(bytes(flat), 9)) + chunk(b"IEND", b"")


# --- Regions ---------------------------------------------------------------------------------------------------------

def chosen(book, sha, words):
    """The regions of exactly this original, by name or by the user's own word for them."""
    known = next((entry for entry in book.values() if sha in (entry["sha256"], entry.get("pixels", {}).get("sha256"))), None)
    if not known:
        raise Refused("이 원본의 영역이 등록되지 않았습니다. 승인본이 맞는지 approved.py verify로 먼저 확인하세요")
    found = []
    for word in words:
        hits = [name for name, region in known["regions"].items() if word == name or word in region["names"]]
        if len(hits) != 1:
            raise Refused(f"'{word}' 영역이 없습니다. 있는 영역: {', '.join(known['regions'])}")
        found += [h for h in hits if h not in found]
    if not found:
        raise Refused("바꿀 영역을 적으세요")
    return known, found


def inside(points, x, y):
    odd, last = False, points[-1]
    for point in points:
        (x1, y1), (x2, y2) = last, point
        if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1:
            odd = not odd
        last = point
    return odd


def share(points, x, y):
    """How much of the pixel lies inside, so that an edge stays smooth."""
    return sum(inside(points, x + a, y + b) for a in (.125, .375, .625, .875) for b in (.125, .375, .625, .875)) / 16


def band(region, x, y, full=None, fade=None):
    """1 on the stroke of the ellipse, then fading to 0. The hidden arc behind `behind` does not count."""
    full, fade = full or region["full"], fade or region["fade"]
    cx, cy, a, b = region["ellipse"]
    px, py = abs(x + .5 - cx), abs(y + .5 - cy)
    t = math.pi / 4
    for _ in range(4):  # nearest point of an ellipse (evolute iteration)
        ex, ey = (a * a - b * b) * math.cos(t) ** 3 / a, (b * b - a * a) * math.sin(t) ** 3 / b
        r, q = math.hypot(a * math.cos(t) - ex, b * math.sin(t) - ey), math.hypot(px - ex, py - ey) or 1e-9
        t = math.atan2(max(0, (py - ey) * r / q + ey) / b, max(0, (px - ex) * r / q + ex) / a)
    away = math.hypot(a * math.cos(t) - px, b * math.sin(t) - py)
    if away >= fade:
        return 0
    weight = 1 if away <= full else (fade - away) / (fade - full)
    if region.get("behind") and y + .5 < cy:
        weight *= 1 - share(region["behind"], x, y)
    return weight


def mask(known, names):
    """{pixel index: weight} of everything that may change. Whatever is not in it must stay as it is."""
    width, height = known["size"]
    weights = {}
    for name in names:
        region = known["regions"][name]
        if "polygon" in region:
            xs, ys = zip(*region["polygon"])
            left, right, top, bottom = min(xs), max(xs), min(ys), max(ys)
        else:
            cx, cy, a, b = region["ellipse"]
            left, right, top, bottom = (cx - a - region["fade"], cx + a + region["fade"],
                                        cy - b - region["fade"], cy + b + region["fade"])
        kept_out = [known["regions"][n] for n in region.get("without", ()) if n not in names]
        for y in range(max(0, math.floor(top)), min(height, math.ceil(bottom) + 1)):
            for x in range(max(0, math.floor(left)), min(width, math.ceil(right) + 1)):
                weight = share(region["polygon"], x, y) if "polygon" in region else band(region, x, y)
                for other in kept_out if weight else ():
                    weight *= 1 - band(other, x, y, *other["stroke"])  # its stroke stays, its glow does not
                if weight > 0:
                    at = y * width + x
                    weights[at] = max(weight, weights.get(at, 0))
    return weights


# --- Work ------------------------------------------------------------------------------------------------------------

def hue_of(color):
    name = WORDS.get(color, color)
    if name not in COLORS:
        raise Refused(f"색은 {', '.join(COLORS)} 중 하나입니다")
    return COLORS[name]


def recolor(picture, weights, color):
    """Turns the hue. Light, shade and the transparent part stay, and grey stays grey."""
    target, step, data = hue_of(color), picture.channels, bytearray(picture.data)
    hues = {}
    x = y = 0.0
    for at in weights:
        r, g, b = (v / 255 for v in data[at * step:at * step + 3])
        hues[at] = colorsys.rgb_to_hsv(r, g, b)
        h, s, v = hues[at]
        x, y = x + math.cos(h * math.tau) * s * v, y + math.sin(h * math.tau) * s * v
    middle = math.atan2(y, x) / math.tau

    def light(h):  # of the pure hue, as the eye sees it
        r, g, b = colorsys.hsv_to_rgb(h, 1, 1)
        return .2126 * r + .7152 * g + .0722 * b
    brightest = max((light(h) for h, s, v in hues.values() if s > .3), default=1)
    for at, weight in weights.items():
        h, s, v = hues[at]
        turn = (h - middle + .5) % 1 - .5
        new = colorsys.hsv_to_rgb((target / 360 - turn * SPREAD) % 1, s,
                                  v * (1 - DEPTH * s * max(0, 1 - light(h) / brightest)))
        for i in range(3):
            old = data[at * step + i]
            data[at * step + i] = round(old + (new[i] * 255 - old) * weight)
    return Picture(*picture.size, step, data)


def compose(picture, other, weights):
    if (picture.size, picture.channels) != (other.size, other.channels):
        raise Refused(f"크기나 형식이 원본과 다릅니다: {other.size}, 원본 {picture.size}. 맞춰 늘이지 않습니다")
    step, data = picture.channels, bytearray(picture.data)
    for at, weight in weights.items():
        for i in range(at * step, at * step + step):
            data[i] = round(data[i] + (other.data[i] - data[i]) * weight)
    return Picture(*picture.size, step, data)


def guard(picture, other, weights):
    """Counts changed pixels in and out of the regions. Any one outside means the result may not be used."""
    if (picture.size, picture.channels) != (other.size, other.channels):
        return {"ok": False, "reason": f"크기나 형식이 다릅니다: 원본 {picture.size}, 결과 {other.size}"}
    step, stride, outside, within, worst, box = picture.channels, picture.width * picture.channels, 0, 0, 0, None
    for y in range(picture.height):
        a, b = picture.data[y * stride:(y + 1) * stride], other.data[y * stride:(y + 1) * stride]
        if a == b:
            continue
        for x in range(picture.width):
            p, q = a[x * step:(x + 1) * step], b[x * step:(x + 1) * step]
            if p == q:
                continue
            if y * picture.width + x in weights:
                within += 1
                continue
            outside += 1
            worst = max(worst, *(abs(m - n) for m, n in zip(p, q)))
            box = [x, y, x, y] if box is None else [min(box[0], x), box[1], max(box[2], x), y]
    answer = {"ok": outside == 0 and within > 0, "outside_changed": outside, "inside_changed": within,
              "region_pixels": len(weights), "pixels": picture.width * picture.height}
    if outside:
        answer.update(worst=worst, outside_box=box, reason="영역 밖이 바뀌었습니다. 이 결과는 쓰지 않습니다")
    elif not within:
        answer["reason"] = "바뀐 것이 없습니다"
    return answer


def compare(left, right, gap=24):
    """Both pictures at their own size in one, the first one on the left."""
    def rgba(p):
        if p.channels == 4:
            return p.data
        flat = bytearray(b"\xff") * (p.width * p.height * 4)
        for i in range(3):
            flat[i::4] = p.data[i::3]
        return flat
    a, b, height, out = rgba(left), rgba(right), max(left.height, right.height), bytearray()
    for y in range(height):
        for data, p in ((a, left), (None, None), (b, right)):
            if p is None:
                out += b"\xff" * gap * 4
            else:
                out += data[y * p.width * 4:(y + 1) * p.width * 4] if y < p.height else b"\xff" * p.width * 4
    return Picture(left.width + gap + right.width, height, 4, out)


def svg(text, layer, color):
    """Gives the filled and stroked shapes of one layer a flat colour. Everything else is compared afterwards."""
    if re.search(r"<!DOCTYPE|<!ENTITY", text, re.I):
        raise Refused("DOCTYPE이 있는 SVG는 다루지 않습니다")
    if not re.fullmatch(r"#[0-9a-fA-F]{6}", color):
        raise Refused("SVG의 색은 #RRGGBB로 적습니다")
    for prefix, uri in re.findall(r'xmlns(?::([\w-]+))?="([^"]+)"', text):
        try:
            ET.register_namespace(prefix, uri)
        except ValueError:
            pass  # ns0 and the like are reserved. The meaning stays the same
    root = ET.fromstring(text)
    spots = [i for i, e in enumerate(root.iter()) if e.get("id") == layer]
    if len(spots) != 1:
        raise Refused(f"'{layer}' 레이어가 {len(spots)}개입니다. 정확히 하나여야 합니다")
    before = [(e.tag, dict(e.attrib), e.text) for e in root.iter()]
    target = list(root.iter())[spots[0]]
    allowed, changed = {id(e) for e in target.iter()}, 0

    def paint(value):
        if value.strip().startswith("url("):
            raise Refused("그라데이션이나 무늬를 쓰는 레이어입니다. 단색으로 바꾸면 모양이 달라집니다")
        return value if value.strip() in ("none", "transparent") else color
    for part in target.iter():
        for key in ("fill", "stroke"):
            if part.get(key) is not None:
                part.set(key, paint(part.get(key)))
        if part.get("style"):
            part.set("style", re.sub(r"(^|;)(\s*(?:fill|stroke)\s*:)([^;]+)", lambda m: m[1] + m[2] + paint(m[3]), part.get("style")))
    after = [(e.tag, dict(e.attrib), e.text) for e in root.iter()]
    for part, old, new in zip(root.iter(), before, after):
        if old != new:
            changed += 1
            if id(part) not in allowed:
                raise Refused("레이어 밖이 바뀌었습니다")
    if not changed:
        raise Refused("이 레이어에는 직접 적힌 색이 없습니다. 바뀐 것이 없습니다")
    return ET.tostring(root, encoding="unicode") + "\n", {"ok": True, "changed": changed, "elements": len(after)}


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="command", required=True)
    for name, files in (("recolor", ["original"]), ("guard", ["original", "result"]), ("compose", ["original", "result"]),
                        ("compare", ["original", "result"]), ("svg", ["original"])):
        one = sub.add_parser(name)
        for file in files:
            one.add_argument(file, type=pathlib.Path)
        if name in ("recolor", "guard", "compose"):
            one.add_argument("--regions", required=True, type=lambda t: [w.strip() for w in t.split(",") if w.strip()])
            one.add_argument("--map", type=pathlib.Path, default=MAP)
        if name in ("recolor", "svg"):
            one.add_argument("--color", required=True)
        if name == "svg":
            one.add_argument("--layer", required=True)
        if name != "guard":
            one.add_argument("--out", required=True, type=pathlib.Path)
    args = parser.parse_args(argv)
    try:
        raw = args.original.read_bytes()
        sha = hashlib.sha256(raw).hexdigest()
        if args.command != "guard" and args.out.exists():
            raise Refused(f"{args.out}이 이미 있습니다. 원본이나 이전 시안을 덮어쓰지 않습니다")
        if args.command == "svg":
            text, answer = svg(raw.decode("utf-8"), args.layer, args.color)
            made = text.encode("utf-8")
        else:
            first = decode(raw)
            second = decode(args.result.read_bytes()) if "result" in args else None
            if args.command == "compare":
                made, answer = encode(compare(first, second)), {"ok": True}
            else:
                known, names = chosen(json.loads(args.map.read_text(encoding="utf-8")), sha, args.regions)
                if tuple(known["size"]) != first.size:
                    raise Refused("등록된 크기와 원본의 크기가 다릅니다")
                weights = mask(known, names)
                if args.command == "guard":
                    made, answer = None, guard(first, second, weights)
                else:
                    # What is checked is the finished file, read back, not the picture in memory.
                    made = encode(recolor(first, weights, args.color) if args.command == "recolor" else compose(first, second, weights))
                    answer = guard(first, decode(made), weights)
                answer["regions"] = names
        if hashlib.sha256(args.original.read_bytes()).hexdigest() != sha:
            raise Refused("작업 중에 원본이 바뀌었습니다")
        answer["original_sha256"] = sha
        if made is not None and answer["ok"]:
            args.out.write_bytes(made)
            answer.update(out=str(args.out), sha256=hashlib.sha256(made).hexdigest())
    except (Refused, OSError, ValueError, zlib.error, struct.error, ET.ParseError) as error:
        sys.exit(f"거부: {error}")
    print(json.dumps(answer, ensure_ascii=False, indent=2))
    return 0 if answer["ok"] else 4


if __name__ == "__main__":
    sys.exit(main())
