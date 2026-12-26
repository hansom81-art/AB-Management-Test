#!/usr/bin/env python3
"""Replaces the NEXUS icons with ones cut from the approved logo. See docs/brand.md.

Only crops, scales and places the symbol and the word mark. It never draws, recolours or stretches them.
"""
import argparse
import hashlib
import json
import pathlib
import re
import sys

from PIL import Image, ImageChops

import dashboard_version

SAFE = 0.8  # maskable icons may lose everything outside a centred circle of this diameter
FULL = 0.96  # other icons survive a circular cut too, because some launchers cut those as well
WORD, GAP = 1.5, 0.07  # width of the word mark and the space above it, in heights of the symbol
ICON = r"icons/[\w.-]+\.(?:svg|png)"


def symbol(source, box):
    """The symbol trimmed to its own edges, and the plain colour around it."""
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
        raise ValueError("the box cuts through the symbol or its background is not plain")
    return image.crop(edges), mask.crop(edges), ground


def points(mask):
    """The outermost pixel corners of every row."""
    for y in range(mask.height):
        row = mask.crop((0, y, mask.width, y + 1)).getbbox()
        if row:
            yield from ((x, side) for x in (row[0], row[2]) for side in (y, y + 1))


def layout(parts, largest):
    """Stacks the symbol above the word mark. Returns (image, scale, x, y) around a centre on their
    common axis, and the radius of the circle that holds them. The centre is halfway down, or with
    `largest` where that circle is smallest, which leaves the artwork a little high but bigger."""
    placed, top, corners = [], 0, []
    for index, (image, mask) in enumerate(parts):
        scale = WORD * parts[0][0].height / image.width if index else 1
        top += GAP * parts[0][0].height if index else 0
        placed.append((image, scale, -image.width * scale / 2, top))
        corners += [((x - image.width / 2) * scale, top + y * scale) for x, y in points(mask)]
        top += image.height * scale
    far = lambda middle: max((x * x + (y - middle) ** 2) ** .5 for x, y in corners)
    low, high = (0, top) if largest else (top / 2, top / 2)
    while high - low > .01:
        third = (high - low) / 3
        low, high = (low, high - third) if far(low + third) < far(high - third) else (low + third, high)
    return [(image, scale, x, y - low) for image, scale, x, y in placed], far(low)


def icon(parts, ground, size, circle):
    """An icon whose artwork fills a centred circle of the given share of its width."""
    placed, radius = layout(parts, circle == SAFE)
    factor, largest = size * circle / 2 / radius, 0
    canvas = Image.new("RGB", (size, size), ground)
    for image, scale, x, y in placed:
        scale *= factor
        largest = max(largest, scale)
        canvas.paste(image.resize([max(1, int(side * scale)) for side in image.size], Image.LANCZOS),
                     (round(size / 2 + x * factor), round(size / 2 + y * factor)))
    return canvas, largest


def apply(source, box, name, app=dashboard_version.APP, word=None):
    if not re.fullmatch(r"[a-z0-9-]+", name):
        raise ValueError("name: lower-case letters, digits and hyphens only")
    if list((app / "icons").glob(f"{name}-*")):
        raise ValueError(f"{name} is already used. Installed apps need a new file name to notice a change")
    with Image.open(source) as opened:
        profile = opened.info.get("icc_profile")
        image, mask, ground = symbol(opened, box)
        mark = [(image, mask)]
        full = mark + ([symbol(opened, word)[:2]] if word else [])
    made, largest = {}, 0
    # The word mark cannot be read in a browser tab, so the 48px icon keeps the symbol only.
    for key, parts, size, circle in (("48", mark, 48, FULL), ("192", full, 192, FULL), ("512", full, 512, FULL),
                                     ("maskable-192", full, 192, SAFE), ("maskable-512", full, 512, SAFE)):
        made[key], scale = icon(parts, ground, size, circle)
        largest = max(largest, scale)
    for key, picture in made.items():
        picture.save(app / "icons" / f"{name}-{key}.png", optimize=True, icc_profile=profile)

    page = app / "index.html"
    text = page.read_text()
    text = re.sub(rf'(<link rel="icon" href="){ICON}', rf"\g<1>icons/{name}-48.png", text)
    page.write_text(re.sub(rf'(<img src="|<link rel="apple-touch-icon" href="){ICON}', rf"\g<1>icons/{name}-192.png", text))
    worker = app / "sw.js"
    worker.write_text(re.sub(rf'"{ICON}"(?:,\s*"{ICON}")*', f'"icons/{name}-48.png", "icons/{name}-192.png"',
                             worker.read_text()))
    path = app / "manifest.webmanifest"
    text = re.sub(r"icons/[\w-]+?-((?:maskable-)?(?:192|512)\.png)", rf"icons/{name}-\1", path.read_text())
    # Android's start screen shows the icon on this colour, so it must match the icon's own background.
    path.write_text(re.sub(r'("background_color": ")[^"]*', r"\g<1>#%02x%02x%02x" % ground, text))

    for old in (app / "icons").iterdir():
        if not old.name.startswith(f"{name}-"):
            old.unlink()
    dashboard_version.main(app)
    return {"source_sha256": hashlib.sha256(pathlib.Path(source).read_bytes()).hexdigest(),
            "symbol": list(image.size), "background": "#%02x%02x%02x" % ground,
            "enlarged": round(largest, 2) if largest > 1 else False}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=pathlib.Path)
    parser.add_argument("--box", required=True, help="왼쪽,위,오른쪽,아래 픽셀. 심벌만 포함하고 글자는 뺀다")
    parser.add_argument("--word", help="아이콘에 함께 넣을 워드마크의 왼쪽,위,오른쪽,아래 픽셀")
    parser.add_argument("--name", required=True, help="새 파일 이름의 앞부분. 예: nexus-3")
    args = parser.parse_args()
    try:
        box, word = (text and tuple(int(n) for n in text.split(",")) for text in (args.box, args.word))
        print(json.dumps(apply(args.source, box, args.name, word=word)))
    except (ValueError, OSError) as error:
        sys.exit(f"거부: {error}")


if __name__ == "__main__":
    main()
