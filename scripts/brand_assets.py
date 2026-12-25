#!/usr/bin/env python3
"""Replaces the NEXUS icons with ones cut from the approved logo. See docs/brand.md.

Only crops, scales and centres the symbol. It never draws, recolours or stretches it.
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


def reach(mask):
    """Distance from the centre to the farthest pixel of the symbol."""
    middle_x, middle_y, far = mask.width / 2, mask.height / 2, 0
    for y in range(mask.height):
        row = mask.crop((0, y, mask.width, y + 1)).getbbox()
        if row:
            x = max(middle_x - row[0], row[2] - middle_x)
            far = max(far, (x * x + max(middle_y - y, y + 1 - middle_y) ** 2) ** .5)
    return far


def icon(image, mask, ground, size, maskable):
    scale = size * SAFE / 2 / reach(mask) if maskable else size * .92 / max(image.size)
    fitted = image.resize([max(1, int(side * scale)) for side in image.size], Image.LANCZOS)
    canvas = Image.new("RGB", (size, size), ground)
    canvas.paste(fitted, ((size - fitted.width) // 2, (size - fitted.height) // 2))
    return canvas, scale


def apply(source, box, name, app=dashboard_version.APP):
    if not re.fullmatch(r"[a-z0-9-]+", name):
        raise ValueError("name: lower-case letters, digits and hyphens only")
    if list((app / "icons").glob(f"{name}-*")):
        raise ValueError(f"{name} is already used. Installed apps need a new file name to notice a change")
    with Image.open(source) as opened:
        profile = opened.info.get("icc_profile")
        image, mask, ground = symbol(opened, box)
    made, largest = {}, 0
    for key, size, maskable in (("48", 48, False), ("192", 192, False), ("512", 512, False),
                                ("maskable-192", 192, True), ("maskable-512", 512, True)):
        made[key], scale = icon(image, mask, ground, size, maskable)
        largest = max(largest, scale)
    for key, picture in made.items():
        picture.save(app / "icons" / f"{name}-{key}.png", optimize=True, icc_profile=profile)

    page = app / "index.html"
    text = page.read_text()
    text = re.sub(rf'(<link rel="icon" href="){ICON}', rf"\g<1>icons/{name}-48.png", text)
    page.write_text(re.sub(rf'(<img src="){ICON}', rf"\g<1>icons/{name}-192.png", text))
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
    parser.add_argument("--name", required=True, help="새 파일 이름의 앞부분. 예: nexus-3")
    args = parser.parse_args()
    try:
        print(json.dumps(apply(args.source, tuple(int(n) for n in args.box.split(",")), args.name)))
    except (ValueError, OSError) as error:
        sys.exit(f"거부: {error}")


if __name__ == "__main__":
    main()
