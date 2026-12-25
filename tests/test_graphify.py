"""Graphify 고정 버전, 세션 시작 훅, 스킬 문서의 회귀 테스트 (#31).

기본 테스트는 가짜 uv를 쓰므로 네트워크가 필요 없다.
GRAPHIFY_E2E=1이면 실제 패키지를 임시 폴더에 설치하고 SKILL.md의 명령을 그대로 실행한다.
"""
import json
import os
import re
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
INSTALL = ROOT / "scripts/install-graphify.sh"
HOOK = ROOT / ".claude/hooks/session-start.sh"
SKILL_DIR = ROOT / ".claude/skills/graphify"
VERSION = re.search(r'^VERSION="(.+)"$', INSTALL.read_text(encoding="utf-8"), re.M)[1]

FAKE_UV = r"""#!/usr/bin/env bash
echo "$*" >>"$FAKE_LOG"
case "$*" in
  "tool dir --bin") echo "$FAKE_BIN" ;;
  "tool dir") echo "$FAKE_TOOLS" ;;
  "tool install "*)
    [ -z "${FAKE_SLEEP:-}" ] || sleep "$FAKE_SLEEP"
    [ -z "${FAKE_FAIL:-}" ] || { echo 'error: "network" down' >&2; exit "$FAKE_FAIL"; } ;;
esac
"""


def bash_blocks(path):
    return re.findall(r"^```bash\n(.*?)^```", path.read_text(encoding="utf-8"), re.M | re.S)


class FakeUv(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        # 공백, 따옴표, $()가 든 경로로 인용 오류를 드러낸다.
        self.tmp = Path(tmp.name)
        self.bin = self.tmp / "it's $(touch pwned) dir"
        self.tools = self.tmp / "my tools"
        self.path_dir = self.tmp / "path"
        python = self.tools / "graphifyy/bin/python"
        for d in (self.bin, python.parent, self.path_dir):
            d.mkdir(parents=True)
        self.write(self.path_dir / "uv", FAKE_UV)
        self.set_version(self.bin / "graphify", VERSION)
        self.set_version(python, VERSION)
        self.python = python
        self.env_file = self.tmp / "env file"
        self.env = {
            "PATH": f"{self.path_dir}:/usr/bin:/bin",
            "HOME": str(self.tmp),
            "FAKE_LOG": str(self.tmp / "uv.log"),
            "FAKE_BIN": str(self.bin),
            "FAKE_TOOLS": str(self.tools),
            "CLAUDE_CODE_REMOTE": "true",
            "CLAUDE_ENV_FILE": str(self.env_file),
        }

    def write(self, path, text):
        path.write_text(text, encoding="utf-8")
        path.chmod(0o755)

    def set_version(self, path, version):
        self.write(path, f"#!/bin/sh\necho 'graphify {version}'\n")

    def run_script(self, script, *args, **env):
        return subprocess.run([str(script), *args], env={**self.env, **env}, cwd=self.tmp,
                              capture_output=True, text=True, timeout=60)


class InstallTest(FakeUv):
    def test_python_option_prints_only_the_pinned_interpreter(self):
        r = self.run_script(INSTALL, "--python")
        self.assertEqual((r.returncode, r.stdout), (0, f"{self.python}\n"), r.stderr)
        log = (self.tmp / "uv.log").read_text()
        self.assertRegex(log, rf"tool install --reinstall --exclude-newer \S+ graphifyy=={re.escape(VERSION)}\n")

    def test_reinstalls_only_when_the_receipt_differs(self):
        cutoff = re.search(r'^EXCLUDE_NEWER="(.+)"$', INSTALL.read_text(encoding="utf-8"), re.M)[1]
        same = f'requirements = [{{ name = "graphifyy", specifier = "=={VERSION}" }}]\nexclude-newer = "{cutoff}"\n'
        for receipt, reinstall in ((same, False), (same.replace(cutoff, "2030-01-01T00:00:00Z"), True)):
            with self.subTest(reinstall=reinstall):
                (self.tools / "graphifyy/uv-receipt.toml").write_text(receipt)
                (self.tmp / "uv.log").unlink(missing_ok=True)
                self.assertEqual(self.run_script(INSTALL).returncode, 0)
                self.assertEqual("--reinstall" in (self.tmp / "uv.log").read_text(), reinstall)

    def test_version_mismatch_fails(self):
        for target in (self.bin / "graphify", self.python):
            with self.subTest(target=target.name):
                self.set_version(target, "9.9.9")
                r = self.run_script(INSTALL, "--python")
                self.assertNotEqual(r.returncode, 0)
                self.assertEqual(r.stdout, "")
                self.set_version(target, VERSION)

    def test_missing_uv_fails(self):
        (self.path_dir / "uv").unlink()
        self.assertNotEqual(self.run_script(INSTALL).returncode, 0)


class HookTest(FakeUv):
    def message(self, r):
        self.assertEqual(r.returncode, 0, r.stderr)
        out = json.loads(r.stdout)
        self.assertEqual(out["hookSpecificOutput"]["hookEventName"], "SessionStart")
        self.assertEqual(out["systemMessage"], out["hookSpecificOutput"]["additionalContext"])
        return out["systemMessage"]

    def test_success_exports_quoted_path_once(self):
        self.env_file.write_text("export OTHER=1\n")
        for _ in range(2):
            self.assertIn("준비 완료", self.message(self.run_script(HOOK)))
        self.assertEqual(len(self.env_file.read_text().splitlines()), 3)
        r = subprocess.run(["bash", "-c", '. "$1"; printf "%s\n" "$OTHER" "$GRAPHIFY_BACKEND" "$PATH"', "_",
                            str(self.env_file)], env=self.env, cwd=self.tmp, stdin=subprocess.DEVNULL,
                           capture_output=True, text=True)
        self.assertEqual(r.stdout.splitlines(), ["1", "none", f"{self.env['PATH']}:{self.bin}"], r.stderr)
        self.assertFalse((self.tmp / "pwned").exists())

    def test_path_already_present_is_not_changed(self):
        self.message(self.run_script(HOOK, PATH=f"{self.env['PATH']}:{self.bin}"))
        self.assertEqual(self.env_file.read_text(), "export GRAPHIFY_BACKEND=none\n")

    def test_failures_are_reported_without_blocking(self):
        cases = {
            "설치 종료 코드 2": {"FAKE_FAIL": "2"},
            "시간 초과": {"FAKE_SLEEP": "20", "GRAPHIFY_INSTALL_TIMEOUT": "1"},
        }
        for expected, env in cases.items():
            with self.subTest(expected):
                text = self.message(self.run_script(HOOK, **env))
                self.assertIn("준비 실패", text)
                self.assertIn(expected, text)
                self.assertFalse(self.env_file.exists())

    def test_unwritable_env_file_is_reported(self):
        text = self.message(self.run_script(HOOK, CLAUDE_ENV_FILE=str(self.tmp / "none/env")))
        self.assertIn("환경 파일에 쓰지 못했습니다", text)

    def test_local_machine_is_untouched(self):
        r = self.run_script(HOOK, CLAUDE_CODE_REMOTE="")
        self.assertEqual((r.returncode, r.stdout), (0, ""))
        self.assertFalse((self.tmp / "uv.log").exists())

    def test_settings_run_only_this_hook_with_a_longer_limit(self):
        hooks = json.loads((ROOT / ".claude/settings.json").read_text())["hooks"]
        self.assertEqual(list(hooks), ["SessionStart"])
        (entry,) = hooks["SessionStart"][0]["hooks"]
        inner = int(re.search(r"GRAPHIFY_INSTALL_TIMEOUT:-(\d+)", HOOK.read_text(encoding="utf-8"))[1])
        self.assertGreater(entry["timeout"], inner + 5)
        self.assertTrue(os.access(HOOK, os.X_OK) and os.access(INSTALL, os.X_OK))


class SkillTest(unittest.TestCase):
    def test_every_command_uses_the_pinned_interpreter(self):
        bad = re.compile(r"\buvx\b|\buv tool\b|\bpip install\b|--upgrade|^\s*(?:\w+=\S*\$\()?graphify\s|"
                         r"^(?!.*install-graphify).*\bpython3 -", re.M)
        for path in SKILL_DIR.rglob("*.md"):
            for block in bash_blocks(path):
                self.assertIsNone(bad.search(block), f"{path.name}: {block[:200]}")
                for line in block.splitlines():
                    if "-m graphify " in line and "save-result" not in line:
                        self.assertIn("GRAPHIFY_BACKEND=none $(cat graphify-out/.graphify_python)", line)

    def test_skill_matches_pinned_version(self):
        self.assertEqual((SKILL_DIR / ".graphify_version").read_text().strip(), VERSION)

    def test_no_signup_or_api_key_flow(self):
        text = "\n".join(p.read_text(encoding="utf-8") for p in SKILL_DIR.rglob("*.md"))
        self.assertNotRegex(text, r"app\.graphify\.com|GEMINI_API_KEY|GOOGLE_API_KEY")


@unittest.skipUnless(os.environ.get("GRAPHIFY_E2E") == "1", "실제 설치 시험은 GRAPHIFY_E2E=1일 때만 실행")
class EndToEndTest(unittest.TestCase):
    """합성 코드만 분석한다. 세션 훅의 새 클라우드 세션 작동을 증명하지는 않는다."""

    def test_skill_commands_on_synthetic_code(self):
        tmp = Path(self.enterContext(tempfile.TemporaryDirectory()))
        work, decoy = tmp / "work", tmp / "decoy"
        src = work / "sample"
        src.mkdir(parents=True)
        decoy.mkdir()
        (src / "calc.py").write_text("def add(a, b):\n    return a + b\n\n\ndef total(xs):\n    r = 0\n"
                                     "    for x in xs:\n        r = add(r, x)\n    return r\n")
        (src / "main.py").write_text("from calc import total\n\n\ndef report():\n    return total([1, 2])\n")
        # 다른 버전의 graphify와, 호출되면 안 되는 claude를 PATH 맨 앞에 둔다.
        for name in ("graphify", "claude"):
            (decoy / name).write_text(f"#!/bin/sh\necho {name} \"$@\" >>'{tmp}/called'\necho 'graphify 0.0.1'\n")
            (decoy / name).chmod(0o755)
        env = {**os.environ, "PATH": f"{decoy}:{os.environ['PATH']}", "CLAUDE_CODE_REMOTE": "true",
               "UV_TOOL_DIR": str(tmp / "tools"), "UV_TOOL_BIN_DIR": str(tmp / "bin"),
               "CLAUDE_ENV_FILE": str(tmp / "env")}

        def sh(script, **extra):
            for a, b in {"${CLAUDE_PROJECT_DIR}": str(ROOT), "INPUT_PATH\nGRAPHIFY_ROOT_EOF": "sample\nGRAPHIFY_ROOT_EOF",
                         "IS_DIRECTED": "False", "IS_FORCE": "False", "= LABELS_DICT": "= {k: 'Group' for k in communities}",
                         "<question>": "total add"}.items():
                script = script.replace(a, b)
            r = subprocess.run(["bash", "-c", script], cwd=work, env={**env, **extra},
                               capture_output=True, text=True, timeout=180)
            self.assertEqual(r.returncode, 0, f"{script[:300]}\n{r.stdout}\n{r.stderr}")
            return r.stdout

        # 의존성이 다른 기존 설치도 고정 시점의 의존성으로 바로잡는다.
        sh(f"uv tool install -q --with networkx==3.4 graphifyy=={VERSION}")
        sh(str(INSTALL))
        self.assertNotEqual("3.4", sh(f"'{tmp}/tools/graphifyy/bin/python' -c 'import networkx; print(networkx.__version__)'").strip())
        sh("uv tool uninstall -q graphifyy")

        # 접속할 수 없으면 훅은 실패를 알리고 0으로 끝난다.
        offline = {"UV_OFFLINE": "1", "UV_CACHE_DIR": str(tmp / "empty-cache")}
        self.assertIn("준비 실패", json.loads(sh(str(HOOK), **offline))["systemMessage"])
        # 설치 후에는 접속 없이도 다시 실행된다.
        self.assertIn("준비 완료", json.loads(sh(str(HOOK)))["systemMessage"])
        self.assertIn("준비 완료", json.loads(sh(str(HOOK), **offline))["systemMessage"])

        blocks = bash_blocks(SKILL_DIR / "SKILL.md")
        pick = lambda marker: next(b for b in blocks if marker in b)
        for marker in ("GRAPHIFY_ROOT_EOF", "from graphify.detect import detect\n", "collect_files, extract",
                       "'nodes':[],'edges':[],'hyperedges':[],'input_tokens':0", "ast = json.loads",
                       "wrote = to_json(G, communities, 'graphify-out/graph.json', force", "diagnose_extraction",
                       "LABELS_DICT", "graphify export html", "save_manifest"):
            sh(pick(marker))
        python = (work / "graphify-out/.graphify_python").read_text()
        self.assertEqual(python, str(tmp / "tools/graphifyy/bin/python"))

        # 다른 설치본을 가리키던 기록도 하위 명령 전에 바로잡는다.
        (work / "graphify-out/.graphify_python").write_text("/usr/bin/python3")
        sh(next(b for b in blocks if "install-graphify.sh" in b and "ROOT_EOF" not in b))
        self.assertEqual((work / "graphify-out/.graphify_python").read_text(), python)

        self.assertIn("total", sh(pick('graphify query "')))
        run = "GRAPHIFY_BACKEND=none $(cat graphify-out/.graphify_python) -m graphify "
        self.assertIn(VERSION, sh(run + "--version"))
        self.assertIn("total", sh(run + "callers add"))
        sh(next(b for b in bash_blocks(SKILL_DIR / "references/update.md") if "cluster-only ." in b))
        self.assertTrue((work / "graphify-out/graph.html").is_file())
        self.assertFalse((tmp / "called").exists(), "PATH의 다른 graphify나 claude가 호출됨")
        shutil.rmtree(work)


if __name__ == "__main__":
    unittest.main()
