"""How fast LIFE SOLVER is after years of use. It measures time, so scripts/run_tests.py runs it when nothing else runs (#325)."""
import pathlib
import subprocess
import unittest

ROOT = pathlib.Path(__file__).parents[1]
ALONE = True  # read by scripts/run_tests.py


class Speed(unittest.TestCase):
    def test_a_thousand_problems(self):
        if subprocess.run(["node", "-e", "require('playwright')"], cwd=ROOT, capture_output=True).returncode:
            self.skipTest("Playwright가 없습니다")
        done = subprocess.run(["node", "tests/life_solver.browser.cjs", "growth"], cwd=ROOT, capture_output=True, text=True, timeout=120)
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)


if __name__ == "__main__":
    unittest.main()
