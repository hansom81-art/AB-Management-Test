#!/usr/bin/env python3
"""Copies the video archive's screen into docs/archive with made-up records, apart from one public video. See docs/video-archive-app.md.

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
# Made-up videos that were only registered, so that every section of the library can be seen.
KEPT = ("[가상] AI로 회의록을 자동으로 정리하는 법", "[가상] 업무 자동화 에이전트 처음 만들기", "[가상] 프롬프트를 짧게 쓰는 다섯 가지 습관",
        "[가상] 엑셀 표를 한눈에 보이게 만들기", "[가상] 하루 10분 영어 회화 연습", "[가상] 여행에서 바로 쓰는 영어 발음",
        "[가상] 고전 철학 입문: 좋은 질문이란", "[가상] 시편으로 하는 아침 묵상", "[가상] 의자에서 하는 허리 스트레칭", "[가상] 비 오는 날의 골목 풍경")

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
        for n, title in enumerate(KEPT):
            store.learn(store.add(f"https://www.youtube.com/watch?v=SYNTH-kept{n}")["id"], title, "가상 채널")
        store.take(real)
        store.learn(store.add(real["url"])["id"], tall=True)  # It is a Short.
        store.bring(json.loads((SOURCE / "public-test" / "WP6g1zump_o.review.json").read_text(encoding="utf-8")))
        return {**store.find(), "provider": "demo", "examples": [], "sections": archive.SECTIONS}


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
