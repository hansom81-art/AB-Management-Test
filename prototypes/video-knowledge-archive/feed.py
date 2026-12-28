"""Reads the Atom feed YouTube offers for one channel. See docs/video-desk.md.

The feed comes from outside, so it is checked as a whole before anything is used: one bad entry refuses all of it.
"""
import datetime
import re
import urllib.request
import xml.etree.ElementTree as ET
import xml.parsers.expat

import archive
from archive import Bad

ADDRESS = "https://www.youtube.com/feeds/videos.xml?channel_id="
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
    def redirect_request(self, *_):
        return None  # Another address is not the feed that was asked for.


def fetch(key, get=urllib.request.build_opener(Stay).open):
    """Asks YouTube for the feed. Only runs when the caller switched the network on; needs no key and no login."""
    try:
        with get(ADDRESS + channel(key), timeout=20) as reply:
            return reply.read(SIZE + 1)
    except OSError:
        raise Bad("unreachable", "feed") from None
