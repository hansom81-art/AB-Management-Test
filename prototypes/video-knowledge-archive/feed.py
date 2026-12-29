"""Reads the Atom feed YouTube offers for one channel. See docs/video-desk.md.

The feed comes from outside, so it is checked as a whole before anything is used: one bad entry refuses all of it.
"""
import datetime
import http.client
import re
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
import xml.parsers.expat

import archive
from archive import Bad

ADDRESS = "https://www.youtube.com/xml/feeds/videos.xml?channel_id="  # The one in Google's guide.
OLDER = "https://www.youtube.com/feeds/videos.xml?channel_id="  # Used here until #322; some translations of the guide still name it.
ATOM, YT = "{http://www.w3.org/2005/Atom}", "{http://www.youtube.com/xml/schemas/2015}"
SIZE, DEPTH, ENTRIES = 1_000_000, 12, 200  # YouTube itself sends about 15 entries.


def channel(key):
    if not re.fullmatch(r"UC[\w-]{22}", key, re.A):
        raise Bad("channel")
    return key


def plain(raw):
    """Refuses entities and deep nesting before a tree is built, in whatever encoding they are written."""
    depth = 0

    def refuse(*_):
        raise Bad("feed", "doctype")

    def start(*_):
        nonlocal depth
        depth += 1
        if depth > DEPTH:
            raise Bad("feed", "depth")

    def end(_):
        nonlocal depth
        depth -= 1
    reader = xml.parsers.expat.ParserCreate()
    reader.StartDoctypeDeclHandler, reader.StartElementHandler, reader.EndElementHandler = refuse, start, end
    reader.Parse(raw, True)


def read(raw, key):
    """The videos of this channel, each once, or Bad when any part of the feed is not as it should be."""
    channel(key)
    if len(raw) > SIZE:
        raise Bad("feed", "size")
    try:
        plain(raw)
        top = ET.fromstring(raw)
    except (xml.parsers.expat.ExpatError, ET.ParseError, ValueError, LookupError):
        raise Bad("feed", "xml") from None
    entries = top.findall(ATOM + "entry")
    if top.tag != ATOM + "feed" or len(entries) > ENTRIES:
        raise Bad("feed", "form")
    found = {}
    for entry in entries:
        def text(path):
            return " ".join((entry.findtext(path) or "").split())
        video, title = text(YT + "videoId"), text(ATOM + "title")
        if text(YT + "channelId") != key:
            raise Bad("feed", "channel")
        url = next((x.get("href", "") for x in entry.findall(ATOM + "link") if x.get("rel") == "alternate"),
                   f"https://www.youtube.com/watch?v={video}")  # The link tells a short from a video.
        try:
            same = archive.identify(url)[0] == f"yt-{video}"
            published = datetime.datetime.fromisoformat(text(ATOM + "published"))
        except (Bad, ValueError):
            raise Bad("feed", "entry") from None
        if not same or not title or published.tzinfo is None:
            raise Bad("feed", "entry")
        found[video] = {"id": video, "url": url, "title": title[:200], "channel": text(f"{ATOM}author/{ATOM}name")[:200], "published": published}
    return list(found.values())


class Stay(urllib.request.HTTPRedirectHandler):
    """Follows nothing by itself: every redirect comes back as an HTTPError for fetch to judge."""
    def http_error_302(self, *_):
        return None
    http_error_301 = http_error_303 = http_error_307 = http_error_308 = http_error_302


def leads(error, url, spare):
    """Whether this answer is a reason to ask the one other known address of the same channel."""
    if error.code in (404, 410):
        return True
    try:
        return error.code in (301, 302, 303, 307, 308) and urllib.parse.urljoin(url, error.headers.get("Location", "")) == spare
    except ValueError:
        return False


def fetch(key, get=urllib.request.build_opener(Stay).open):
    """Asks YouTube for the feed. Only runs when the caller switched the network on; needs no key and no login.

    At most two requests, and only to the two fixed addresses: what a redirect says is compared, never requested.
    """
    channel(key)
    for url, spare in ((ADDRESS + key, OLDER + key), (OLDER + key, None)):
        try:
            with get(url, timeout=20) as reply:
                raw = reply.read(SIZE + 1)
            # The guide's address answers 200 with a feed that holds no video, also for a channel that has many (#325).
            # Taken as it is, that would look like "nothing new" for ever.
            if spare and b"<entry" not in raw:
                continue
            return raw
        except urllib.error.HTTPError as error:
            error.close()
            if not (spare and leads(error, url, spare)):
                raise Bad("unreachable", f"feed: {'redirect refused, ' if 300 <= error.code < 400 else ''}HTTP {error.code}") from None
        except (OSError, http.client.HTTPException) as error:
            # A proxy that refuses the tunnel means YouTube was never asked, so it says nothing about the address.
            blocked = "Tunnel connection failed" in str(error)
            raise Bad("unreachable", "feed: blocked by this network's proxy, YouTube not reached" if blocked else "feed: no connection") from None
