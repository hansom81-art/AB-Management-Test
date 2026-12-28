#!/usr/bin/env python3
"""Checks the GitHub Actions Gemini key without spending money. See docs/video.md.

Default: model list and token counts only, which Google does not bill.
Generation runs only with --free-tier-confirmed, because no unbilled call was
found that proves the key's project has no billing attached.
"""
import argparse
import json
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / ".claude/skills/watch/scripts"))
import gemini  # noqa: E402  (reuses its request code and key redaction)

MODEL = "gemini-3.5-flash-lite"
VIDEO = "https://www.youtube.com/watch?v=WP6g1zump_o"
TEXT = "Reply with exactly this word and nothing else: PONG"
VIDEO_QUESTION = "영상에 나온 도구 이름을 화면에 적힌 그대로 시간순으로 모두 적어 줘."
BASE = f"{gemini.API}/v1beta"


def step(name, action):
    """Runs one call and prints its outcome; returns None when it failed."""
    try:
        result = action()
    except SystemExit as err:  # gemini.py has already removed the key.
        print(f"[실패] {name}: {err}")
        return None
    print(f"[성공] {name}: {result}")
    return result


def post(key, path, body):
    status, _, raw = gemini._call("POST", f"{BASE}/{path}", key, data=json.dumps(body).encode(),
                                  headers={"Content-Type": "application/json"})
    return status, json.loads(raw)


def list_models(key):
    status, _, raw = gemini._call("GET", f"{BASE}/models?pageSize=1000", key)
    names = {m["name"].removeprefix("models/") for m in json.loads(raw).get("models", [])}
    if MODEL not in names:
        raise SystemExit(f"HTTP {status}, 모델 목록에 {MODEL} 없음")
    return f"HTTP {status}, 모델 {len(names)}개, {MODEL} 있음"


def count(key, part):
    status, data = post(key, f"models/{MODEL}:countTokens", {"contents": [{"parts": [part]}]})
    if not data.get("totalTokens"):
        raise SystemExit(f"HTTP {status}, 토큰 수 없음")
    return f"HTTP {status}, 모델 {MODEL}, {data['totalTokens']} 토큰"


def generate_text(key):
    answer = post(key, "interactions", {"model": MODEL, "input": [{"type": "text", "text": TEXT}]})
    status, data = answer
    text = "".join(p.get("text", "") for s in data.get("steps", []) if s.get("type") == "model_output"
                   for p in s.get("content", []))
    if text.strip().strip(".") != "PONG":
        raise SystemExit(f"HTTP {status}, 예상과 다른 응답: {text[:200]!r}")
    return f"HTTP {status}, 모델 {MODEL}, 응답 {text.strip()!r}"


def generate_video(key):
    answer = gemini.ask({"uri": VIDEO}, VIDEO_QUESTION,
                        model=MODEL, key=key)
    return f"모델 {MODEL}, {answer['total_tokens']} 토큰\n{answer['text']}"


def main(argv=None):
    top = argparse.ArgumentParser(description=__doc__)
    top.add_argument("--free-tier-confirmed", action="store_true",
                     help="사용자가 키의 프로젝트가 Free 등급이라고 확인한 뒤에만 사용")
    top.add_argument("--skip-video", action="store_true", help="텍스트 응답만 생성하고 영상 분석은 하지 않음")
    args = top.parse_args(argv)
    if os.environ.get("GITHUB_EVENT_NAME") == "pull_request":
        # A changed file is no reason to call Google again (#292). Start the workflow by hand to check the key.
        print("[생략] PR에서는 Gemini를 호출하지 않음. 키 확인은 workflow를 직접 실행")
        return 0
    key = os.environ.get("GEMINI_API_KEY", "").strip()
    if not key:
        print("[실패] GEMINI_API_KEY가 이 실행에 전달되지 않음")
        return 1
    print("[확인] GEMINI_API_KEY 전달됨 (값은 출력하지 않음)")
    if step("키 인증과 모델 목록", lambda: list_models(key)) is None:
        return 1
    if step("텍스트 토큰 계산", lambda: count(key, {"text": TEXT})) is None:
        return 1
    # Informational: this endpoint may not accept links even where generation does.
    step("공개 영상 토큰 계산", lambda: count(key, {"fileData": {"fileUri": VIDEO}}))
    if not args.free_tier_confirmed:
        print("[보류] 응답 생성: 키의 무료 등급이 확인되지 않아 실행하지 않음")
        return 0
    if step("텍스트 응답 생성", lambda: generate_text(key)) is None:
        return 1
    if args.skip_video:
        print("[생략] 공개 영상 분석: --skip-video")
        return 0
    return 0 if step("공개 영상 분석", lambda: generate_video(key)) else 1


if __name__ == "__main__":
    sys.exit(main())
