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
            self.assertEqual(result["artwork"], [300, 200])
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

    def test_the_archive_wears_the_approved_logo(self):
        """Cuts the current approved original again as docs/brand.md says and compares every pixel (#297)."""
        item, = (i for i in brand_assets.approved.load() if i["id"].startswith("bch/logo@") and i["state"] == "approved")
        source = ROOT / item["file"]
        for app in brand_assets.with_original(ROOT / "docs/archive"):
            brand_assets.check_source(source, ROOT / "docs/archive")
            with Image.open(source) as opened:
                art = brand_assets.symbol(opened, (300, 40, 1240, 990))
            for key, size, share in (("48", 48, brand_assets.FULL), ("192", 192, brand_assets.FULL), ("512", 512, brand_assets.FULL),
                                     ("maskable-192", 192, brand_assets.SAFE), ("maskable-512", 512, brand_assets.SAFE)):
                with Image.open(app / "icons" / f"bch-1-{key}.png") as used:
                    self.assertEqual(used.convert("RGB").tobytes(), brand_assets.icon(*art, size, share)[0].tobytes(), key)

    def test_pages_in_subfolders_follow_the_new_icon(self):
        app = self.app.parent / "workspace"
        shutil.copytree(ROOT / "docs/workspace", app)
        brand_assets.apply(self.source, BOX, "test-1", app)
        for file in ("alert/index.html", "alert/sw.js"):
            used = set(re.findall(r"icons/([\w.-]+)", (app / file).read_text()))
            self.assertTrue(used)
            self.assertFalse([n for n in used if not (app / "icons" / n).is_file()], file)
        self.assertEqual({v.split("-")[1] for v in dashboard_version.current(app)}, {dashboard_version.digest(app)})

    def test_a_neighbouring_page_that_borrows_the_icon_follows_it(self):
        near = self.app.parent / "install"
        shutil.copytree(ROOT / "docs/install", near)
        brand_assets.apply(self.source, BOX, "test-1", self.app)
        used = re.findall(r"\.\./dashboard/(icons/[\w.-]+)", (near / "index.html").read_text())
        self.assertTrue(used)
        self.assertFalse([n for n in used if not (self.app / n).is_file()])

    def test_the_video_archive_and_the_screen_it_is_copied_from(self):
        self.assertEqual([p.relative_to(ROOT).as_posix() for p in brand_assets.with_original(ROOT / "docs/archive")],
                         ["prototypes/video-knowledge-archive/web", "docs/archive"])
        self.assertEqual(brand_assets.with_original(self.app), [self.app])
        for n, source in enumerate(brand_assets.with_original(ROOT / "docs/archive")):
            app = self.app.parent / f"copy{n}"
            shutil.copytree(source, app)
            brand_assets.apply(self.source, BOX, "test-1", app)
            files = {p.name for p in (app / "icons").iterdir()}
            self.assertEqual(files, {f"test-1-{k}.png" for k in ("48", "192", "512", "maskable-192", "maskable-512")})
            used = {n for f in ("index.html", "sw.js", "manifest.webmanifest")
                    for n in re.findall(r"icons/([\w.-]+)", (app / f).read_text())}
            self.assertEqual(used, files)
            for i in json.loads((app / "manifest.webmanifest").read_text())["icons"]:
                self.assertEqual("maskable" in i["src"], i["purpose"] == "maskable", i)

    def test_keeps_shape_and_colour_and_fits_the_safe_circle(self):
        brand_assets.apply(self.source, BOX, "test-1", self.app)
        for name in ("test-1-512.png", "test-1-maskable-512.png"):
            image, (width, height) = self.painted(name)
            self.assertAlmostEqual(width / height, 1.5, delta=.02)
            self.assertEqual(image.getpixel((256, 256)), BLUE)
            self.assertEqual(image.getpixel((0, 0)), (255, 255, 255))
        self.assertLessEqual((width ** 2 + height ** 2) ** .5, 512 * brand_assets.SAFE + 2)

    def test_a_word_mark_survives_a_round_cut_and_is_left_out_of_the_small_icon(self):
        image = Image.new("RGB", (900, 900), "white")
        draw = ImageDraw.Draw(image)
        draw.polygon(((450, 100), (650, 350), (450, 600), (250, 350)), fill=BLUE)
        draw.rectangle((150, 640, 749, 759), fill="black")
        image.save(self.source)
        brand_assets.apply(self.source, (50, 50, 850, 850), "test-1", self.app, small=(200, 50, 700, 620))
        for key, share in (("192", 1), ("512", 1), ("maskable-192", .8), ("maskable-512", .8)):
            image, (width, height) = self.painted(f"test-1-{key}.png")
            size = image.width
            self.assertAlmostEqual(width / height, 600 / 660, delta=.03)
            self.assertGreater(width, size * .5)
            data = image.load()
            for y in range(size):
                for x in range(size):
                    if min(data[x, y]) < 240:
                        self.assertLessEqual(((x + .5 - size / 2) ** 2 + (y + .5 - size / 2) ** 2) ** .5,
                                             size * share / 2 + 1.5, key)
        image, _ = self.painted("test-1-48.png")
        self.assertFalse([c for _, c in image.getcolors(9999) if max(c) < 40], "too small to read there")

    def test_a_round_logo_leaves_its_shadow_behind(self):  # 244
        image = Image.new("RGB", (400, 400), (244, 246, 250))
        draw = ImageDraw.Draw(image)
        draw.ellipse((60, 80, 370, 399), fill=(150, 150, 160))  # the shadow runs off the picture
        draw.ellipse((50, 50, 349, 349), fill=BLUE)
        image.save(self.source)
        with self.assertRaises(ValueError):
            brand_assets.apply(self.source, (40, 40, 380, 400), "test-1", self.app)
        for wrong in ((50, 50, 350, 300), (50, 50, 450, 450)):
            with self.assertRaises(ValueError):
                brand_assets.apply(self.source, wrong, "test-1", self.app, cut=brand_assets.disc)
        brand_assets.apply(self.source, (50, 50, 350, 350), "test-1", self.app, cut=brand_assets.disc)
        for key, share in (("48", brand_assets.FULL), ("512", brand_assets.FULL), ("maskable-512", brand_assets.SAFE)):
            image = Image.open(self.app / "icons" / f"test-1-{key}.png").convert("RGB")
            size, data = image.width, image.load()
            for y in range(size):
                for x in range(size):
                    far = ((x + .5 - size / 2) ** 2 + (y + .5 - size / 2) ** 2) ** .5 - size * share / 2
                    if abs(far) > max(4, size * .02):  # scaling smooths this much of the edge
                        want = BLUE if far < 0 else (244, 246, 250)
                        self.assertLessEqual(max(abs(a - b) for a, b in zip(data[x, y], want)), 6, (key, x, y))

    def test_refuses_without_changing_anything(self):
        version = dashboard_version.digest(self.app)
        used = next((self.app / "icons").glob("*-512.png")).name.split("-512")[0].removesuffix("-maskable")
        for box, name in (((150, 50, 450, 350), "test-1"), ((0, 0, 40, 40), "test-1"),
                          ((0, 0, 9999, 10), "test-1"), (BOX, used), (BOX, "../x")):
            with self.assertRaises(ValueError):
                brand_assets.apply(self.source, box, name, self.app)
        self.assertEqual(dashboard_version.digest(self.app), version)

    def test_only_the_current_approved_logo_of_the_same_brand(self):
        nexus = ROOT / next(i["file"] for i in brand_assets.approved.load() if i["state"] == "approved" and i["id"].startswith("nexus/logo@"))
        brand_assets.check_source(nexus, ROOT / "docs/dashboard")
        for source, app in ((nexus, "workspace"), (self.source, "dashboard"), (nexus, "elsewhere")):
            with self.subTest(source=source.name, app=app), self.assertRaises(ValueError):
                brand_assets.check_source(source, ROOT / "docs" / app)


if __name__ == "__main__":
    unittest.main()
