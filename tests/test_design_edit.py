"""Precise edits (#243): only the named part changes, the original never does. Synthetic pictures, plus the real drafts."""
import contextlib
import io
import json
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import approved  # noqa: E402
import design_edit as edit  # noqa: E402

BLUE, GREY = (20, 120, 250), (180, 180, 180)
SVG = """<svg xmlns="http://www.w3.org/2000/svg" xmlns:x="http://example.org/x" viewBox="0 0 10 10">
<rect id="ground" width="10" height="10" fill="#ffffff"/>
<g id="gem" x:label="gem"><path d="M1 1L9 9" fill="#0000ff"/><path d="M1 1" style="fill:none;stroke:#00ffff"/></g>
<rect id="shiny" fill="url(#g)"/><g id="plain"/><g id="twice"/><g id="twice"/></svg>"""


class Synthetic(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.original, self.map = self.root / "original.png", self.root / "map.json"
        self.draw(self.original)
        self.map.write_text(json.dumps({"app/logo@1": {"sha256": approved.digest(self.original), "size": [60, 60], "regions": {
            "gem": {"names": ["수정"], "polygon": [[10, 10], [30, 10], [30, 30], [10, 30]]},
            "ring": {"names": ["띠"], "ellipse": [40, 40, 10, 6], "full": 1, "fade": 3}}}}))

    def draw(self, path, channels=4, spot=None):
        data = bytearray()
        for y in range(60):
            for x in range(60):
                blue = 10 <= x < 30 and 10 <= y < 30 or 25 <= x and 30 <= y or (x, y) == (0, 59)
                data += bytes((*(BLUE if blue else GREY), 128)[:channels])
        if spot:
            data[(spot[1] * 60 + spot[0]) * channels] ^= 1  # as small as a change can be
        path.write_bytes(edit.encode(edit.Picture(60, 60, channels, data)))

    def run_tool(self, *words, code=0):
        said = io.StringIO()
        with contextlib.redirect_stdout(said):
            self.assertEqual(edit.main([str(w) for w in words]), code)
        return json.loads(said.getvalue())

    def refused(self, *words):
        with self.assertRaises(SystemExit) as stop:
            edit.main([str(w) for w in words])
        self.assertIn("거부", str(stop.exception))

    def test_only_the_named_part_changes_and_the_original_stays(self):
        before, out = self.original.read_bytes(), self.root / "red.png"
        answer = self.run_tool("recolor", self.original, "--regions", "수정", "--color", "붉게", "--out", out, "--map", self.map)
        self.assertEqual((answer["outside_changed"], answer["inside_changed"], answer["regions"]), (0, 400, ["gem"]))
        self.assertEqual(self.original.read_bytes(), before)
        a, b = edit.decode(before), edit.decode(out.read_bytes())
        for y in range(60):  # counted here again, without the tool's own check
            for x in range(60):
                p, q = (bytes(i.data[(y * 60 + x) * 4:(y * 60 + x) * 4 + 4]) for i in (a, b))
                if 10 <= x < 30 and 10 <= y < 30:
                    self.assertTrue(q[0] > 200 > 60 > q[2] and q[3] == 128, q)
                else:
                    self.assertEqual(p, q)
        self.refused("recolor", self.original, "--regions", "gem", "--color", "red", "--out", out, "--map", self.map)
        self.refused("recolor", self.original, "--regions", "gem", "--color", "red", "--out", self.original, "--map", self.map)
        self.assertEqual(self.original.read_bytes(), before)

    def test_one_pixel_outside_is_enough_to_refuse_a_generated_picture(self):
        other, out = self.root / "made.png", self.root / "safe.png"
        self.draw(other, spot=(59, 0))
        answer = self.run_tool("guard", self.original, other, "--regions", "gem", "--map", self.map, code=4)
        self.assertEqual((answer["outside_changed"], answer["worst"], answer["outside_box"]), (1, 1, [59, 0, 59, 0]))
        # The same picture through compose keeps nothing from outside, so here nothing at all is left of it.
        self.run_tool("compose", self.original, other, "--regions", "gem", "--out", out, "--map", self.map, code=4)
        self.assertFalse(out.exists())
        self.draw(other, spot=(20, 20))
        self.assertEqual(self.run_tool("compose", self.original, other, "--regions", "gem", "--out", out, "--map", self.map)["inside_changed"], 1)
        self.draw(other, channels=3)
        self.refused("compose", self.original, other, "--regions", "gem", "--out", self.root / "x.png", "--map", self.map)

    def test_an_unknown_original_part_or_colour_is_refused(self):
        lookalike, out = self.root / "lookalike.png", self.root / "x.png"
        self.draw(lookalike, spot=(0, 0))
        broken = self.root / "broken.png"
        broken.write_bytes(self.original.read_bytes()[:-20])
        for picture, part, color in ((lookalike, "gem", "red"), (self.original, "날개", "red"), (self.original, "gem", "반짝"), (broken, "gem", "red")):
            with self.subTest(picture=picture.name, part=part, color=color):
                self.refused("recolor", picture, "--regions", part, "--color", color, "--out", out, "--map", self.map)
        self.assertFalse(out.exists())

    def test_every_png_filter_is_read(self):
        import struct
        import zlib
        picture = edit.decode(self.original.read_bytes())
        rows, stride, above = bytearray(), 240, bytes(240)
        for y in range(60):
            line, kind = picture.data[y * stride:(y + 1) * stride], y % 5
            rows.append(kind)
            for i, v in enumerate(line):
                a, b, c = (line[i - 4] if i > 3 else 0), above[i], (above[i - 4] if i > 3 else 0)
                near = min((abs(b - c), 0, a), (abs(a - c), 1, b), (abs(a + b - 2 * c), 2, c))[2]
                rows.append((v - (0, a, b, (a + b) // 2, near)[kind]) & 255)
            above = line
        body = zlib.compress(bytes(rows))
        raw = self.original.read_bytes()
        whole = raw[:33] + struct.pack(">I", len(body)) + b"IDAT" + body + struct.pack(">I", zlib.crc32(b"IDAT" + body)) + raw[-12:]
        self.assertEqual(edit.decode(whole).data, picture.data)

    def test_both_side_by_side(self):
        out = self.root / "both.png"
        self.run_tool("compare", self.original, self.original, "--out", out)
        self.assertEqual(edit.decode(out.read_bytes()).size, (144, 60))

    def test_svg_changes_one_layer_and_refuses_what_is_unclear(self):
        text, answer = edit.svg(SVG, "gem", "#c81e1e")
        self.assertEqual((answer["changed"], text.count("#c81e1e")), (2, 2))
        self.assertIn('fill="#ffffff"', text)
        self.assertIn("fill:none", text)
        self.assertIn('x:label="gem"', text)
        for layer in ("shiny", "plain", "twice", "없음"):
            with self.subTest(layer), self.assertRaises(edit.Refused):
                edit.svg(SVG, layer, "#c81e1e")
        with self.assertRaises(edit.Refused):
            edit.svg("<!DOCTYPE svg>" + SVG, "gem", "#c81e1e")


class Registered(unittest.TestCase):
    """The real drafts are made again from the approved original by what the list says about them."""
    def test_drafts_are_the_original_plus_the_registered_edit(self):
        items, book = approved.load(), json.loads(edit.MAP.read_text(encoding="utf-8"))
        by = {i["id"]: i for i in items}
        for name, entry in book.items():
            self.assertEqual(by[name]["sha256"], entry["sha256"])
        pictures = {}
        for item in (i for i in items if i["edit"] and "regions" in i["edit"] and i["file"] and by[i["parent"]]["file"]):
            with self.subTest(item["id"]):
                parent = by[item["parent"]]
                self.assertEqual(approved.digest(ROOT / parent["file"]), parent["sha256"])
                if parent["id"] not in pictures:
                    pictures[parent["id"]] = edit.decode((ROOT / parent["file"]).read_bytes())
                original, draft = pictures[parent["id"]], edit.decode((ROOT / item["file"]).read_bytes())
                known, names = edit.chosen(book, parent["sha256"], item["edit"]["regions"])
                weights = edit.mask(known, names)
                self.assertTrue(edit.guard(original, draft, weights)["ok"])
                self.assertEqual(edit.recolor(original, weights, item["edit"]["color"]).data, draft.data)


if __name__ == "__main__":
    unittest.main()
