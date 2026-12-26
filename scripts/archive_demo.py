#!/usr/bin/env python3
"""Copies the video archive's screen into docs/archive with made-up records. See docs/video-archive-app.md.

The screen itself is edited only in prototypes/video-knowledge-archive/web. Files written by hand here
are index.html, manifest.webmanifest, sw.js, api.js and demo.css.
"""
import json
import pathlib
import sys
import tempfile
from unittest import mock

import dashboard_version

ROOT = pathlib.Path(__file__).parents[1]
SOURCE = ROOT / "prototypes" / "video-knowledge-archive"
APP = ROOT / "docs" / "archive"
COPIED = ("app.js", "base.css", "style.css", "icons/icon-192.png", "icons/icon-512.png",
          "icons/maskable-192.png", "icons/maskable-512.png")
WHEN = "2026-12-25T00:00:00+00:00"
# Marks on made-up videos, so that the topics on the first screen have something to show.
INTEREST = {"yt-SYNTH-demo1": 2, "yt-SYNTH-demo2": 3}

sys.path.insert(0, str(SOURCE))
import analyze  # noqa: E402
import archive  # noqa: E402
import gemini_relay  # noqa: E402


def records():
    """Runs the real program on the made-up examples and files the one public test video."""
    real = json.loads((SOURCE / "public-test" / "WP6g1zump_o.json").read_text(encoding="utf-8"))
    if real["url"] not in gemini_relay.PUBLIC_TESTS:
        raise SystemExit("정해진 공개 시험 영상만 공개할 수 있습니다")
    with tempfile.TemporaryDirectory() as folder, mock.patch.object(archive, "now", lambda: WHEN):
        store, provider = archive.Archive(pathlib.Path(folder) / "archive.db"), analyze.Mock()
        for url in sorted(provider.videos):
            key = store.add(url)["id"]
            store.begin(key)
            analyze.run(store, provider, key)
            if key in INTEREST:
                store.edit(key, {"interest": INTEREST[key]})
        store.take(real)
        store.bring(json.loads((SOURCE / "public-test" / "WP6g1zump_o.review.json").read_text(encoding="utf-8")))
        return {**store.find(), "categories": archive.CATEGORIES, "provider": "demo", "examples": []}


def made():
    """What the generated files must contain, by name."""
    out = {name: (SOURCE / "web" / name).read_bytes() for name in COPIED}
    body = json.dumps(records(), ensure_ascii=False, indent=1)
    out["demo.js"] = f"// 합성 예시와 공개 시험 영상 1개. scripts/archive_demo.py made this file.\nexport default {body};\n".encode()
    return out


def main():
    for name, content in made().items():
        path = APP / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(content)
    dashboard_version.main(APP)


if __name__ == "__main__":
    sys.exit(main())
