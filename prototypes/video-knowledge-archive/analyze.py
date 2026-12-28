"""Asks a provider to analyse a video, section by section. See docs/video-archive.md.

The only provider that sends anything out is Gemini, and only when the server was started
with --provider gemini and a key is set. The default provider reads made-up examples.
"""
import copy
import hashlib
import json
import os
import pathlib
import time
import urllib.parse
import urllib.request

import archive
import evidence

HERE = pathlib.Path(__file__).parent
PROMPT = (HERE / "prompt.md").read_text(encoding="utf-8")
PROMPT_VERSION = "video-prompt/1-" + hashlib.sha256(PROMPT.encode()).hexdigest()[:8]
SECTION = 30 * 60
TRIES, WAITS, TIMEOUT = 3, (5, 30), 300
AGAIN = {408, 429, 500, 502, 503, 504}
LOCAL_ONLY = ("pattern", "minLength", "maxLength", "maxItems", "minItems")


def answer_schema():
    """Gemini ignores some limits and rejects others as too complex, so those are checked here only."""
    def strip(rule):
        if type(rule) is dict:
            return {k: {n: strip(p) for n, p in v.items()} if k == "properties" else strip(v)
                    for k, v in rule.items() if k not in LOCAL_ONLY}
        return rule
    return strip(copy.deepcopy(archive.SCHEMA["$defs"]["content"]))


class Mock:
    """Made-up analyses for made-up videos. Any other link is left for a real analysis."""
    name, model, synthetic = "mock", "synthetic", True

    def __init__(self, folder=HERE / "synthetic"):
        self.videos = {v["url"]: v for v in (json.loads(p.read_text(encoding="utf-8")) for p in sorted(folder.glob("*.json")))}

    def ready(self, url):
        if url not in self.videos:
            raise archive.Bad("not_connected")

    def duration(self, url):
        return self.videos[url]["duration"]

    def section(self, url, start, end, spend):
        for part in self.videos[url]["parts"]:
            if part["start"] == start:
                return part["content"]
        raise archive.Bad("rate_limit")


class Keep:
    """Keeps videos without analysing them. Asks YouTube for the title and channel only when the owner says so."""
    name, model, synthetic = "keep", "", False

    def __init__(self, address="https://www.youtube.com/oembed"):
        self.address = address

    def ready(self, url):
        raise archive.Bad("not_analysing")

    def about(self, url):
        """Empty when YouTube does not answer: the video is kept all the same and the owner can name it."""
        if not url.startswith("https://www.youtube.com/"):
            return {}
        try:
            asked = f"{self.address}?{urllib.parse.urlencode({'url': url, 'format': 'json'})}"
            with urllib.request.urlopen(asked, timeout=6) as reply:
                got = json.loads(reply.read(100_000))
            text = {ours: " ".join(got[theirs].split())[:200] or None
                    for ours, theirs in (("title", "title"), ("channel", "author_name")) if type(got.get(theirs)) is str}
            return {**text, "tall": type(got.get("height")) is type(got.get("width")) is int and got["height"] > got["width"]}
        except (OSError, ValueError, AttributeError):
            return {}


class Gemini:
    name, synthetic = "gemini", False

    def __init__(self, model=None, address=None, wait=time.sleep, deep=False):
        self.deep = deep
        self.model = model or os.environ.get("VIDEO_ARCHIVE_MODEL") or "gemini-3.5-flash-lite"
        self.address, self.wait = address, wait

    def ready(self, url):
        if not url.startswith("https://www.youtube.com/"):
            raise archive.Bad("unsupported")
        if url not in archive.PUBLIC_TESTS:
            raise archive.Bad("free_tier")  # The program cannot tell a free key from a paid one.
        if not os.environ.get("GEMINI_API_KEY"):
            raise archive.Bad("no_key")  # Checked last, so a missing key is never given as the reason for a link no key would open.
        try:
            import google.genai  # noqa: F401
        except ImportError:
            raise archive.Bad("no_sdk") from None

    def duration(self, url):
        return None  # The API does not report it; the owner may type it in.

    def ask(self, video, text, rules=PROMPT, shape=None):
        from google import genai
        from google.genai import types
        client = genai.Client(api_key=os.environ["GEMINI_API_KEY"], http_options=types.HttpOptions(
            base_url=self.address, timeout=TIMEOUT * 1000,
            retry_options=types.HttpRetryOptions(attempts=1)))  # Retries are counted in section().
        return client.interactions.create(
            model=self.model, store=False, system_instruction=rules,
            input=[video, {"type": "text", "text": text}],
            response_format={"type": "text", "mime_type": "application/json", "schema": answer_schema()} if shape is None else shape)

    def send(self, spend, *asked):
        for turn in range(TRIES):
            spend()
            try:
                reply = self.ask(*asked)
                break
            except Exception as error:  # The SDK has several error families; none may escape with the key or content.
                status = getattr(error, "status_code", None)
                lost = status is None and ("Timeout" in type(error).__name__ or "Connection" in type(error).__name__)
                if (status in AGAIN or lost) and turn < TRIES - 1:
                    self.wait(WAITS[turn])
                    continue
                code = {400: "bad_request", 401: "key_refused", 403: "forbidden", 404: "not_available", 429: "rate_limit"}
                raise archive.Bad(code.get(status, "unreachable" if lost or status in AGAIN else "provider")) from None
        if reply.status != "completed":
            raise archive.Bad("incomplete")
        return reply

    def evidence(self, url, duration, spend):
        def ask(kind, question):
            how = {"type": "static", "content_layers": ["audio"]}  # Without the frames, on-screen text cannot pass for speech.
            if kind != "sound":
                start, end = kind.removeprefix("clip:").split("-")
                how = {"type": "static", "start_offset": f"{start}s", "end_offset": f"{end}s"}
            reply = self.send(spend, {"type": "video", "uri": url, "processing": how}, "Follow the instructions.", question, {"type": "text"})
            return reply.output_text, self.model, None
        return evidence.collect(ask, duration)

    def section(self, url, start, end, spend):
        video, text = {"type": "video", "uri": url}, "Analyse the whole video."
        if end is not None:
            video["processing"] = {"type": "static", "start_offset": f"{start}s", "end_offset": f"{end}s"}
            text = (f"This is the section from {start // 60:02d}:{start % 60:02d} to {end // 60:02d}:{end % 60:02d} "
                    "of a longer video. Give times from the start of the whole video.")
        reply = self.send(spend, video, text)
        try:
            content = json.loads(reply.output_text)
        except (TypeError, ValueError):
            raise archive.Bad("bad_answer") from None
        try:
            archive.check(content, "content")
        except archive.Bad:
            raise archive.Bad("bad_answer") from None
        return content


def sections(stretches):
    return [(at, min(at + SECTION, end)) for start, end in stretches for at in range(start, end, SECTION)]


def run(store, provider, key, fill=False, limit=20):
    """Analyses the whole video, or only what is missing. Call after store.begin(key).

    Stops at the first failure and keeps the sections already received.
    """
    error = "internal"
    try:
        video = store.get(key)
        url, old = video["url"], store.latest(key)
        provider.ready(url)
        duration = video["duration"] or provider.duration(url)
        made = {"schema": "video-analysis/1", "synthetic": provider.synthetic, "url": url, "provider": provider.name,
                "model": provider.model, "prompt": getattr(provider, "prompt", PROMPT_VERSION), "analyzed_at": archive.now(), "duration": duration, "parts": []}
        same = old and all(old[k] == made[k] for k in ("provider", "model", "prompt", "duration"))
        if fill and same:
            made["parts"] = old["parts"]
        todo = sections(archive.gaps(duration, made["parts"])) if duration else [(0, None)]
        error = None
        for start, end in todo:
            try:
                content = provider.section(url, start, end, lambda: store.spend(limit))
            except archive.Bad as bad:
                error = bad.code
                break
            made["parts"] = [*made["parts"], {"start": start, "end": end, "content": content}]
        if made["parts"] and not error and getattr(provider, "deep", False):
            made["evidence"] = provider.evidence(url, duration, lambda: store.spend(limit))
        # A failed rerun must not replace a fuller analysis with a shorter one.
        if made["parts"] and not (error and old and len(made["parts"]) < len(old["parts"])):
            store.take(made)
    except archive.Bad as bad:
        error = bad.code
    except Exception:
        error = "internal"
        raise
    finally:
        store.finish(key, error)
    return error
