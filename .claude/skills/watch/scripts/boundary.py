"""What may leave this machine for a free API or a public log: fixed public test material, nothing else (#292).

Not part of the original watch skill. The free tier's terms forbid personal, sensitive and confidential material,
and neither a link nor a question shows whether it is one of those. So there is no switch, flag or consent here:
whatever is not listed below stays. gemini.py asks again right before every request.
"""
from __future__ import annotations

import hashlib
import json
import re

# Exact addresses only. A short link, an extra parameter or a redirect could lead somewhere else.
# The same videos as PUBLIC_TESTS in prototypes/video-knowledge-archive/archive.py; a test keeps them equal.
VIDEOS = {"https://www.youtube.com/watch?v=WP6g1zump_o", "https://www.youtube.com/watch?v=jNQXAC9IVRw"}
PAGES = {"https://aistudio.google.com/docs/terms", "https://aistudio.google.com/docs/pricing",
         "https://aistudio.google.com/docs/google-search", "https://aistudio.google.com/docs/video-understanding",
         "https://antigravity.google/docs/remote-agents/"}
PAGE_QUESTION = "이 페이지의 본문을 원문 그대로 옮겨 적어라. 요약하거나 다른 페이지로 대신하지 마라."
PAGE_LEAD = "\n\nRead this page and answer only from it: "

# Added to a question by this repository's own code.
PROMPT_SUFFIX = ('\n\nCite an MM:SS (or H:MM:SS) timestamp for every claim about a specific moment. '
                 'Separate what is seen from what is heard when it matters. If the video does not '
                 'show or say something needed to answer, say so plainly instead of guessing.')
SOUND_NOTE = "\n\nYou received only the sound, no picture. Never describe the screen; say it was not received."

# Fingerprints of the fixed test questions; tests/test_send_boundary.py names each one and fails when a text changes.
QUESTIONS = {"59255596c91fbf7e", "5f179ecf3c528439", "5751028a40c5e010", "0bbdbc1d8fe71efa", "1167d8d5b32add4e",
             "709468980396fcfa", "9925fa34f1a08b6a", "7e81d3fe80efaacc", "20888ce58ebf699b", "cebce1d40e9d2ce3",
             "c4ec9fa8de4c6fb5", "3220f778aadd9983", "6dce530b8faf5f85"}

API = "https://generativelanguage.googleapis.com/v1beta/"


class Blocked(SystemExit):
    """Never carries the address or question: its message may end up in a public log."""

    def __init__(self, what):
        super().__init__(f"전송 차단: {what}. 무료 API와 공개 기록에는 정해진 공개 시험 자료와 시험 질문만 보냅니다. "
                         "아무것도 보내지 않았습니다. 영상 파일은 --engine local --no-whisper로 이 환경에서만 분석하세요.")


def mark(text):
    return hashlib.sha256(" ".join(text.split()).encode()).hexdigest()[:16]


def question(text):
    if not isinstance(text, str) or mark(text) not in QUESTIONS:
        raise Blocked("정해진 시험 질문이 아님")


def video(url):
    if not isinstance(url, str) or url not in VIDEOS:
        raise Blocked("공개 시험 영상이 아님")


def request(req):
    """A relay request, before it is put in the public log or sent to Google."""
    if req["kind"] == "page":
        if req["url"] not in PAGES or req["question"] != PAGE_QUESTION:
            raise Blocked("정해진 공개 문서와 질문이 아님")
    elif req["kind"] in ("video", "sound") or re.fullmatch(r"clip:\d{1,5}-\d{1,5}", req["kind"]):
        video(req["url"])
        question(req["question"])
    else:  # A search is a question in the user's own words.
        raise Blocked("허용하지 않는 요청 종류")


def _only(part, *keys):
    if not isinstance(part, dict) or set(part) - set(keys):
        raise Blocked("알 수 없는 전송 형식")


def _parts(parts, tools):
    if not isinstance(parts, list) or not parts:
        raise Blocked("알 수 없는 전송 형식")
    for part in parts:
        if isinstance(part, dict) and "fileData" in part:
            _only(part, "fileData")
            _only(part["fileData"], "fileUri")
            video(part["fileData"].get("fileUri"))
        elif isinstance(part, dict) and part.get("type") == "video":
            _only(part, "type", "uri", "processing")
            video(part.get("uri"))
            how = part.get("processing")
            if how != "agentic":
                _only(how, "type", "start_offset", "end_offset", "content_layers")
                if (how.get("type") != "static" or how.get("content_layers", ["audio"]) != ["audio"]
                        or not all(re.fullmatch(r"\d{1,6}s", str(how.get(k, "0s"))) for k in ("start_offset", "end_offset"))):
                    raise Blocked("알 수 없는 전송 형식")
        else:
            _only(part, "type", "text")
            text = part.get("text")
            if part.get("type", "text") != "text" or not isinstance(text, str):
                raise Blocked("알 수 없는 전송 형식")
            if tools:
                if text not in {PAGE_QUESTION + PAGE_LEAD + url for url in PAGES}:
                    raise Blocked("정해진 공개 문서와 질문이 아님")
            else:
                question(text.removesuffix(PROMPT_SUFFIX).removesuffix(SOUND_NOTE))


def outgoing(method, url, data=None, headers=None):
    """The last check, on the very bytes about to be sent. Anything it does not recognise stays here."""
    if set(headers or {}) - {"Content-Type"}:
        raise Blocked("알 수 없는 전송 형식")
    if method == "GET" and data is None and re.fullmatch(re.escape(API) + r"models\?pageSize=\d{1,4}", url):
        return
    counting = re.fullmatch(re.escape(API) + r"models/gemini-[a-z0-9.-]+:countTokens", url)
    if method != "POST" or not (counting or url == API + "interactions") or not isinstance(data, bytes):
        raise Blocked("파일 업로드이거나 허용하지 않는 주소")
    try:
        body = json.loads(data)
    except ValueError:
        raise Blocked("알 수 없는 전송 형식") from None
    if counting:
        _only(body, "contents")
        for content in body.get("contents") or [None]:
            _only(content, "parts")
            _parts(content.get("parts"), False)
        return
    _only(body, "model", "input", "store", "tools")
    if not re.fullmatch(r"gemini-[a-z0-9.-]+", str(body.get("model"))) or body.get("store", False) is not False:
        raise Blocked("알 수 없는 전송 형식")
    if "tools" in body and body["tools"] != [{"type": "url_context"}]:
        raise Blocked("허용하지 않는 도구")
    _parts(body.get("input"), "tools" in body)
