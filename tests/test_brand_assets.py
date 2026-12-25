import json
import pathlib
import re
import shutil
import sys
import tempfile
import unittest

ROOT = pathlib.Path(__file__).parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
try:
    from PIL import Image, ImageDraw
    import brand_assets
except ImportError:
    Image = None
import dashboard_version

BLUE, BOX = (20, 60, 200), (50, 50, 450, 350)


@unittest.skipUnless(Image, "Pillow is not installed")
class BrandAssets(unittest.TestCase):
    """Uses a plain synthetic shape, not an imitation of the approved logo."""

    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.app = pathlib.Path(folder.name) / "dashboard"
        shutil.copytree(ROOT / "docs/dashboard", self.app)
        self.source = pathlib.Path(folder.name) / "source.png"
        image = Image.new("RGB", (900, 400), "white")
        draw = ImageDraw.Draw(image)
        draw.rectangle((100, 100, 399, 299), fill=BLUE)  # 300x200 symbol
        draw.rectangle((500, 150, 800, 250), fill="black")  # stands in for the word mark
        image.save(self.source)

    def painted(self, name):
        image = Image.open(self.app / "icons" / name).convert("RGB")
        return image, brand_assets.symbol(image, (0, 0, *image.size))[0].size

    def test_every_place_uses_the_new_icon_and_a_new_version(self):
        before = dashboard_version.current(self.app)
        for name in ("test-1", "test-2"):  # the second run replaces the first
            result = brand_assets.apply(self.source, BOX, name, self.app)
            self.assertEqual(result["symbol"], [300, 200])
            files = {p.name for p in (self.app / "icons").iterdir()}
            self.assertEqual(files, {f"{name}-{k}.png" for k in
                                     ("48", "192", "512", "maskable-192", "maskable-512")})
            used = set()
            for file in ("index.html", "sw.js", "manifest.webmanifest"):
                used |= set(re.findall(r"icons/([\w.-]+)", (self.app / file).read_text()))
            self.assertEqual(used, files)
            after = dashboard_version.current(self.app)
            self.assertEqual({v.split("-")[1] for v in after}, {dashboard_version.digest(self.app)})
            self.assertNotEqual(before, after)
            before = after
        self.assertEqual(json.loads((self.app / "manifest.webmanifest").read_text())["background_color"], "#ffffff")

    def test_keeps_shape_and_colour_and_fits_the_safe_circle(self):
        brand_assets.apply(self.source, BOX, "test-1", self.app)
        for name in ("test-1-512.png", "test-1-maskable-512.png"):
            image, (width, height) = self.painted(name)
            self.assertAlmostEqual(width / height, 1.5, delta=.02)
            self.assertEqual(image.getpixel((256, 256)), BLUE)
            self.assertEqual(image.getpixel((0, 0)), (255, 255, 255))
        self.assertLessEqual((width ** 2 + height ** 2) ** .5, 512 * brand_assets.SAFE + 2)

    def test_refuses_without_changing_anything(self):
        version = dashboard_version.digest(self.app)
        used = next((self.app / "icons").glob("*-512.png")).name.split("-512")[0].removesuffix("-maskable")
        for box, name in (((150, 50, 450, 350), "test-1"), ((0, 0, 40, 40), "test-1"),
                          ((0, 0, 9999, 10), "test-1"), (BOX, used), (BOX, "../x")):
            with self.assertRaises(ValueError):
                brand_assets.apply(self.source, box, name, self.app)
        self.assertEqual(dashboard_version.digest(self.app), version)


if __name__ == "__main__":
    unittest.main()
