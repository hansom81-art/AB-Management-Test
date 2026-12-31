import pathlib
import subprocess
import unittest

ROOT = pathlib.Path(__file__).parents[1]


class WorkspaceUpdate(unittest.TestCase):
    def test_browser(self):
        """#377: an installed app replaces itself without losing anything. A file of its own, so that it runs beside tests/test_workspace.py."""
        if subprocess.run(["node", "-e", "require('playwright')"], cwd=ROOT, capture_output=True).returncode:
            self.skipTest("Playwright가 없습니다")
        done = subprocess.run(["node", "tests/workspace_update.browser.cjs"], cwd=ROOT, capture_output=True, text=True, timeout=240)
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)


if __name__ == "__main__":
    unittest.main()
