"""watch 스킬의 외부 전송 금지 규칙과 로컬 분석 회귀 테스트 (#44)."""
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SKILL = Path(__file__).resolve().parent.parent / ".claude/skills/watch"


class WatchSkill(unittest.TestCase):
    def test_repository_rules_come_first(self):
        text = (SKILL / "SKILL.md").read_text(encoding="utf-8")
        self.assertIn('version: "0.3.2"', text)
        self.assertRegex(text, r"# /watch\n\n## Repository rules")
        self.assertIn("--engine local --no-whisper", text)

    @unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "ffmpeg 없음")
    def test_local_video_yields_one_frame_per_scene(self):
        with tempfile.TemporaryDirectory() as tmp:
            video = Path(tmp) / "v.mp4"
            colors = [a for c in ("red", "green", "blue")
                      for a in ("-f", "lavfi", "-i", f"color={c}:s=320x180:d=4")]
            subprocess.run(["ffmpeg", "-v", "error", *colors, "-filter_complex",
                            "[0][1][2]concat=n=3:v=1", "-pix_fmt", "yuv420p", str(video)], check=True)
            # A key in the environment must not matter: the documented flags stay local.
            env = {**os.environ, "HOME": tmp, "GEMINI_API_KEY": "fake", "GROQ_API_KEY": "fake",
                   "PYTHONDONTWRITEBYTECODE": "1"}
            result = subprocess.run(
                [sys.executable, str(SKILL / "scripts/watch.py"), str(video), "--engine", "local",
                 "--no-whisper", "--out-dir", tmp], capture_output=True, text=True, env=env, timeout=120)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertNotIn("Gemini", result.stdout)
            self.assertEqual(re.findall(r"\(t=(\d\d:\d\d)", result.stdout), ["00:00", "00:04", "00:08"])


if __name__ == "__main__":
    unittest.main()
