"""Asks a model to watch a video, one stretch at a time. See README.md.

`Mock` answers from files. `Gemini` uses the official google-genai SDK and is the only
place that can contact an outside service; without a key it stops before doing so.
"""
import copy
import json
import os
import pathlib
import re
import time

import archive

HERE = pathlib.Path(__file__).parent
PROMPT, PROMPT_ID = (HERE / "prompt-1.txt").read_text("utf-8"), "prompt-1"
STRETCH = 30 * 60           # seconds of video per request
LONGEST = 8 * 3600          # the documented free daily allowance for YouTube video
TIMEOUT = 300               # seconds per request
WAITS = (5, 20)             # so at most three requests per stretch
LONGEST_WAIT = 60
RETRY = {429: "rate_limited", 500: "server", 502: "server", 503: "server", 504: "server"}
STOP = {400: "bad_request", 401: "auth", 402: "billing", 403: "forbidden", 404: "not_found_there"}


class Failed(Exception):
    def __init__(self, code, retry=False, wait=None):
        super().__init__(code)
        self.code, self.retry, self.wait = code, retry, wait


def stretches(duration):
    """Without a known length there is one open-ended request and the coverage stays unknown."""
    if not duration:
        return [(0, None)]
    return [(s, min(s + STRETCH, duration)) for s in range(0, duration, STRETCH)]


def rules_for_model():
    """The content schema without the keywords that the API ignores or does not list. We check those."""
    def strip(node):
        if type(node) is dict:
            return {k: strip(v) for k, v in node.items() if k not in ("$id", "pattern", "minLength", "maxLength")}
        return node
    return strip(copy.deepcopy(archive.CONTENT))


def ask(provider, url, start, end, sleep):
    for wait in (*WAITS, None):
        try:
            text, watched = provider.watch(url, start, end)
            content = archive.read_content(archive.read_json(text))
            if not content["video_accessible"]:
                raise Failed("no_video")
            return content, watched
        except archive.Bad:
            raise Failed("bad_answer") from None   # asking again would spend quota on a guess
        except Failed as problem:
            if not problem.retry or wait is None or (problem.wait or 0) > LONGEST_WAIT:
                raise
            sleep(max(wait, problem.wait or 0))


def analyze(provider, url, duration, before=None, sleep=time.sleep):
    """A whole analysis. `before` is an earlier one whose good stretches are kept."""
    if duration and duration > LONGEST:
        raise Failed("too_long")
    provider.ready(url)
    plan = [(s, e, None) for s, e in stretches(duration)]
    if before:
        source = before["source"]
        if (source["provider"], source["model"], source["prompt"]) != (provider.name, provider.model, PROMPT_ID):
            raise Failed("model_changed")
        plan = [(p["start"], p["end"], p["content"]) for p in before["segments"]]
        duration = before["duration"]
    parts, seen, stop = [], [], None
    for start, end, kept in plan:
        error, content = None, kept
        if kept:
            seen.append(source["watched"])
        elif stop:
            error = stop
        else:
            try:
                content, watched = ask(provider, url, start, end, sleep)
                seen.append(watched)
            except Failed as problem:
                error = problem.code
                if error not in ("bad_answer", "timeout", "blocked", "incomplete"):
                    stop = error    # the same thing would happen to every later stretch
        parts.append({"start": start, "end": end, "error": error, "content": content})
    if not seen:
        raise Failed(parts[0]["error"])
    return {"schema": "video-analysis/1", "synthetic": provider.name == "mock", "url": url,
            "source": {"provider": provider.name, "model": provider.model, "prompt": PROMPT_ID,
                       "analyzed_at": archive.now(), "watched": all(seen)},
            "duration": duration, "segments": parts}


class Mock:
    """Replays made-up answers, including failures. It knows only the made-up videos."""
    name, model = "mock", "synthetic-1"

    def __init__(self, folder=HERE / "synthetic" / "gemini"):
        self.folder, self.calls = pathlib.Path(folder), 0

    def file(self, url):
        return self.folder / f"{archive.canonical(url)[0].removeprefix('yt-')}.json"

    def ready(self, url):
        if not self.file(url).is_file():
            raise Failed("no_sample")

    def watch(self, url, start, end):
        self.calls += 1
        answer = json.loads(self.file(url).read_text("utf-8")).get(str(start))
        if type(answer) is int:
            raise Failed(RETRY.get(answer) or STOP.get(answer, "other"), answer in RETRY)
        return answer if type(answer) is str else json.dumps(answer, ensure_ascii=False), True


class Gemini:
    name = "gemini"

    def __init__(self, key=None, model=None, client=None):
        # Only this variable is read. The SDK by itself would prefer GOOGLE_API_KEY.
        self.key = key or os.environ.get("GEMINI_API_KEY") or None
        self.model = model or os.environ.get("GEMINI_MODEL") or "gemini-3.8-flash"
        self.client = client

    def ready(self, url):
        if not self.key and not self.client:
            raise Failed("no_key")
        if archive.canonical(url)[2] != "youtube":
            raise Failed("site")
        if not self.client:
            self.client = self.connect()

    def connect(self, **options):
        try:
            from google import genai
            from google.genai import types
        except ImportError:
            raise Failed("no_sdk") from None
        # The SDK retries by itself unless told not to, which would multiply our own limit.
        options = types.HttpOptions(retry_options=types.HttpRetryOptions(attempts=1), **options)
        return genai.Client(api_key=self.key, enterprise=False, http_options=options)

    def watch(self, url, start, end):
        video = {"type": "video", "uri": url, "resolution": "low"}
        where = "영상 전체"
        if end is not None:
            video["processing"] = {"type": "static", "start_offset": f"{start}s", "end_offset": f"{end}s"}
            where = f"전체 영상의 {archive.clock(start)}부터 {archive.clock(end)}까지"
        try:
            answer = self.client.interactions.create(
                model=self.model, system_instruction=PROMPT, store=False, timeout=TIMEOUT,
                automatic_continuation=False,
                input=[video, {"type": "text", "text": f"분석 범위: {where}"}],
                response_format={"type": "text", "mime_type": "application/json", "schema": rules_for_model()})
        except Exception as problem:
            raise self.reason(problem) from None   # the original could carry the request
        status = getattr(answer, "status", None)
        if status != "completed":
            raise Failed("blocked" if status == "failed" else "incomplete")
        return answer.output_text or "", self.saw_video(answer)

    @staticmethod
    def saw_video(answer):
        """Whether the bill lists video input. If not, the answer is kept but cannot be registered."""
        used = getattr(getattr(answer, "usage", None), "input_tokens_by_modality", None) or []
        return any(str(u.modality).lower() == "video" and (u.tokens or 0) > 0 for u in used)

    @staticmethod
    def reason(problem):
        code = getattr(problem, "status_code", None)
        if code in RETRY:
            found = getattr(getattr(problem, "response", None), "headers", {}).get("retry-after", "")
            return Failed(RETRY[code], True, int(found) if re.fullmatch(r"\d{1,6}", found) else None)
        if code:
            return Failed(STOP.get(code, "other"))
        if "timeout" in type(problem).__name__.lower():
            return Failed("timeout")               # it may have been counted, so not asked again
        return Failed("network")
