#!/usr/bin/env python3
"""Replaces the icons of NEXUS, or of the app given with --app, with ones cut from the approved logo. See docs/brand.md.

Only crops, scales and centres the approved artwork. It never draws, recolours or stretches it.
"""
import argparse
import hashlib
import json
import pathlib
import re
import sys

from PIL import Image, ImageChops, ImageDraw

import approved
import dashboard_version

ROOT = pathlib.Path(__file__).parents[1]
SAFE = 0.8  # maskable icons may lose everything outside a centred circle of this diameter
FULL = 0.96  # other icons survive a circular cut too, because some launchers cut those as well
BRANDS = {"dashboard": "nexus", "workspace": "ab-workspace", "archive": "bch"}  # app folder: whose logo it wears
ORIGINALS = {"archive": "prototypes/video-knowledge-archive/web"}  # app folder: the screen it is copied from, which wears the same icons
ICON = r"icons/[\w.-]+\.(?:svg|png)"


def symbol(source, box):
    """The artwork trimmed to its own edges, and the plain colour around it."""
    image = source.convert("RGBA")
    image = Image.alpha_composite(Image.new("RGBA", image.size, "white"), image).convert("RGB")
    left, top, right, bottom = box
    if not (0 <= left < right <= image.width and 0 <= top < bottom <= image.height):
        raise ValueError(f"box {box} is outside the {image.width}x{image.height} image")
    image = image.crop(box)
    ground = image.getpixel((0, 0))
    mask = ImageChops.difference(image, Image.new("RGB", image.size, ground)).convert("L").point(
        lambda v: 255 if v > 12 else 0)
    edges = mask.getbbox()
    if not edges:
        raise ValueError("the box is empty")
    if edges[0] == 0 or edges[1] == 0 or edges[2] == image.width or edges[3] == image.height:
        raise ValueError("the box cuts through the artwork or its background is not plain")
    return image.crop(edges), mask.crop(edges), ground


def disc(source, box):
    """A round logo cut along its own edge, for an original with a shadow around it. The box touches the edge on
    all four sides. What lies outside, the shadow, becomes the colour of the original's corner."""
    image = source.convert("RGB")
    left, top, right, bottom = box
    if not (0 <= left < right <= image.width and 0 <= top < bottom <= image.height):
        raise ValueError(f"box {box} is outside the {image.width}x{image.height} image")
    if abs((right - left) - (bottom - top)) > .02 * (right - left):
        raise ValueError(f"box {box} is not around a circle")
    ground, image = image.getpixel((0, 0)), image.crop(box)
    mask = Image.new("L", [side * 4 for side in image.size])
    ImageDraw.Draw(mask).ellipse((0, 0, mask.width - 1, mask.height - 1), fill=255)
    mask = mask.resize(image.size, Image.LANCZOS)
    return Image.composite(image, Image.new("RGB", image.size, ground), mask), mask.point(lambda v: 255 if v > 12 else 0), ground


def circle_of(mask, smallest):
    """Height of the centre and radius of the circle that holds the artwork. The centre is halfway
    down, or with `smallest` where the circle is smallest: a little off centre, but bigger."""
    corners = []
    for y in range(mask.height):
        row = mask.crop((0, y, mask.width, y + 1)).getbbox()
        if row:
            corners += [(x - mask.width / 2, side) for x in (row[0], row[2]) for side in (y, y + 1)]

    def far(middle):
        return max((x * x + (y - middle) ** 2) ** .5 for x, y in corners)

    low, high = (0, mask.height) if smallest else (mask.height / 2, mask.height / 2)
    while high - low > .1:
        third = (high - low) / 3
        low, high = (low, high - third) if far(low + third) < far(high - third) else (low + third, high)
    return low, far(low)


def icon(image, mask, ground, size, share):
    """An icon whose artwork stays inside a centred circle of the given share of its width."""
    middle, radius = circle_of(mask, share == SAFE)
    scale = size * share / 2 / radius
    fitted = image.resize([max(1, int(side * scale)) for side in image.size], Image.LANCZOS)
    canvas = Image.new("RGB", (size, size), ground)
    canvas.paste(fitted, ((size - fitted.width) // 2, round(size / 2 - middle * scale)))
    return canvas, scale


def apply(source, box, name, app=dashboard_version.APP, small=None, cut=symbol):
    if not re.fullmatch(r"[a-z0-9-]+", name):
        raise ValueError("name: lower-case letters, digits and hyphens only")
    if list((app / "icons").glob(f"{name}-*")):
        raise ValueError(f"{name} is already used. Installed apps need a new file name to notice a change")
    with Image.open(source) as opened:
        profile = opened.info.get("icc_profile")
        art = cut(opened, box)
        mark = symbol(opened, small) if small else art
    made, largest = {}, 0
    # A word mark cannot be read in a browser tab, so the 48px icon may use a smaller part.
    for key, part, size, share in (("48", mark, 48, FULL), ("192", art, 192, FULL), ("512", art, 512, FULL),
                                   ("maskable-192", art, 192, SAFE), ("maskable-512", art, 512, SAFE)):
        made[key], scale = icon(*part, size, share)
        largest = max(largest, scale)
    for key, picture in made.items():
        picture.save(app / "icons" / f"{name}-{key}.png", optimize=True, icc_profile=profile)

    for page in app.glob("*.html"):  # NEXUS has a second one, DESIGN STUDIO
        text = re.sub(rf'(<link rel="icon" href="){ICON}', rf"\g<1>icons/{name}-48.png", page.read_text())
        page.write_text(re.sub(rf'(<img src="|<link rel="apple-touch-icon" href="){ICON}', rf"\g<1>icons/{name}-192.png", text))
    worker = app / "sw.js"
    worker.write_text(re.sub(rf'"{ICON}"(?:,\s*"{ICON}")*', f'"icons/{name}-48.png", "icons/{name}-192.png"',
                             worker.read_text()))
    path = app / "manifest.webmanifest"
    text = re.sub(r"icons/(?:[\w-]+?-)??((?:maskable-)?(?:192|512)\.png)", rf"icons/{name}-\1", path.read_text())
    # Android's start screen shows the icon on this colour, so it must match the icon's own background.
    path.write_text(re.sub(r'("background_color": ")[^"]*', r"\g<1>#%02x%02x%02x" % art[2], text))

    for inner in (p for p in app.glob("*/**/*") if p.suffix in (".html", ".js")):  # such as workspace/alert
        inner.write_text(re.sub(r"icons/[\w-]+?-((?:maskable-)?(?:48|192|512)\.png)", rf"icons/{name}-\1", inner.read_text()))

    # Neighbouring pages may borrow this app's icon, as docs/install does with the one of NEXUS.
    for near in (p for p in app.parent.glob("*/*") if p.parent != app and p.suffix in (".html", ".js")):
        text = near.read_text()
        fixed = re.sub(rf"(\.\./{app.name}/icons/)(?:[\w-]+?-)??((?:maskable-)?(?:48|192|512)\.png)", rf"\g<1>{name}-\2", text)
        if fixed != text:
            near.write_text(fixed)

    for old in (app / "icons").iterdir():
        if not old.name.startswith(f"{name}-"):
            old.unlink()
    dashboard_version.main(app)
    return {"source_sha256": hashlib.sha256(pathlib.Path(source).read_bytes()).hexdigest(),
            "artwork": list(art[0].size), "background": "#%02x%02x%02x" % art[2],
            "enlarged": round(largest, 2) if largest > 1 else False}


def with_original(app):
    """The screen the app is copied from comes first, then the app."""
    first = ORIGINALS.get(app.resolve().name)
    return [*([ROOT / first] if first else []), app]


def check_source(source, app):
    """Only the current approved original of this app's own brand may become its icon."""
    brand = BRANDS.get(app.resolve().name)
    if not brand:
        raise ValueError(f"{app}: 어느 브랜드의 앱인지 BRANDS에 적으세요")
    _, answer = approved.verify(approved.load(), source)
    if answer["decision"] != "approved" or not any(i.startswith(f"{brand}/logo@") for i in answer["ids"]):
        raise ValueError(f"{brand}의 현재 승인본이 아닙니다. docs/approved-assets.md를 보세요: "
                         + json.dumps(answer, ensure_ascii=False))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=pathlib.Path)
    parser.add_argument("--box", required=True, help="홈 화면 아이콘에 넣을 그림의 왼쪽,위,오른쪽,아래 픽셀")
    parser.add_argument("--small", help="48px 아이콘에 넣을 부분(글씨를 뺀 심벌)의 왼쪽,위,오른쪽,아래 픽셀")
    parser.add_argument("--round", action="store_true", help="둥근 로고를 테두리를 따라 자른다. 바깥에 그림자가 있는 원본용. --box는 테두리에 꼭 맞춘다")
    parser.add_argument("--name", required=True, help="새 파일 이름의 앞부분. 예: nexus-3")
    parser.add_argument("--app", type=pathlib.Path, default=dashboard_version.APP, help="앱 폴더. 기본값은 NEXUS")
    args = parser.parse_args()
    try:
        box, small = (text and tuple(int(n) for n in text.split(",")) for text in (args.box, args.small))
        check_source(args.source, args.app)
        for app in with_original(args.app):
            print(json.dumps(apply(args.source, box, args.name, app, small=small, cut=disc if args.round else symbol)))
    except (ValueError, OSError) as error:
        sys.exit(f"거부: {error}")


if __name__ == "__main__":
    main()
