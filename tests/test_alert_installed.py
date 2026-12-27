import base64
import json
import pathlib
import sys
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).parents[1] / "scripts"))
import alert_installed as a  # noqa: E402


def export(*sources):
    files = [{"name": "appsscript", "type": "json", "source": "{}"}] + [{"name": "Code", "type": "server_js", "source": s} for s in sources]
    return {"content": base64.b64encode(json.dumps({"files": files}).encode()).decode()}


class Installed(unittest.TestCase):
    def setUp(self):
        self.now = a.published()

    def state(self, *sources):
        return a.check(export(*sources), self.now)

    def test_the_published_code_is_recognised_even_with_windows_line_ends(self):
        self.assertEqual(self.state(self.now.replace("\n", "\r\n"))["state"], "최신 코드 저장됨")
        self.assertEqual(self.state(self.now)["published"], json.loads((a.ALERT / "version.json").read_text())["version"])

    def test_an_older_copy_is_reported_with_its_version(self):
        old = self.state(self.now.replace(self.state(self.now)["published"], "5162e36c"))
        self.assertEqual((old["state"], old["saved"]), ("이전 코드", "5162e36c"))

    def test_a_changed_copy_is_not_called_current(self):
        self.assertEqual(self.state(self.now + "\nfunction extra() {}")["state"], "저장본이 고쳐짐")

    def test_other_projects_are_left_alone(self):
        self.assertFalse(self.state("function myFunction() {}")["alert"])
        self.assertFalse(self.state()["alert"])


if __name__ == "__main__":
    unittest.main()
