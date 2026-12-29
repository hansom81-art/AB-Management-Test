import contextlib
import io
import pathlib
import sys
import tempfile
import threading
import time
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "scripts"))
import run_tests  # noqa: E402

CASE = "import os, unittest\nclass T(unittest.TestCase):\n    def test_it(self):\n        "


class RunTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = pathlib.Path(folder.name)

    def write(self, **files):
        for name, text in files.items():
            (self.folder / f"test_{name}.py").write_text(text, encoding="utf-8")
        return sorted(self.folder.glob("test_*.py"))

    def test_never_more_than_the_machine_has_and_measuring_alone(self):
        files = self.write(**{f"b{i}": "# x.browser" + ".cjs" for i in range(4)}, **{f"s{i}": "" for i in range(4)}, zero="ALONE = True\n", one="ALONE = True\n")
        weights = {f: run_tests.weigh(f) for f in files}
        for cores in (1, 3, 4):
            now, seen, most, lock = [], [], 0, threading.Lock()

            def run(path):
                nonlocal most
                with lock:
                    now.append(path)
                    if weights[path] is None:
                        self.assertEqual(now, [path])
                        self.assertGreaterEqual(len(seen), 8)
                    else:
                        most = max(most, sum(min(weights[p], cores) for p in now))
                time.sleep(.01)
                with lock:
                    now.remove(path)
                    seen.append(path)
            run_tests.schedule(files, cores, run)
            self.assertEqual((sorted(seen), most), (files, cores))

    def run_all(self, *more):
        with contextlib.redirect_stdout(io.StringIO()) as out:
            return run_tests.main(["--tests", str(self.folder), *more]), out.getvalue()

    def test_one_failure_fails_everything_and_is_shown_once(self):
        self.write(good=CASE + "pass", bad=CASE + "self.fail('the reason')", none="", skip=CASE + "self.skipTest('x')", folder=CASE + "assert '/tests-' in os.environ['TMPDIR']")
        code, out = self.run_all("--logs", str(self.folder / "logs"))
        self.assertEqual((code, out.count("Ran 1 test"), out.count("AssertionError: the reason")), (1, 1, 1))
        self.assertRegex(out, r"5 files, 4 tests, 1 skipped, 2 files failed, \d+s: test_bad, test_none")
        self.assertIn("the reason", (self.folder / "logs" / "test_bad.log").read_text())
        self.assertEqual(self.run_all("test_good")[0], 0)

    def test_a_file_that_hangs_fails(self):
        self.write(slow=CASE + "__import__('time').sleep(30)")
        code, out = self.run_all("--limit", "1")
        self.assertEqual(code, 1)
        self.assertIn("(timeout)", out)

    def test_an_unknown_name_is_an_error(self):
        self.write(good=CASE + "pass")
        with self.assertRaises(SystemExit), contextlib.redirect_stderr(io.StringIO()):
            self.run_all("test_godo")


if __name__ == "__main__":
    unittest.main()
