#!/usr/bin/env python3
"""Free, local image and video making. See docs/media-studio.md.

studio.py setup [--cuda]      build the engine and fetch the model (once)
studio.py check               what this computer can do
studio.py image "설명"        make one image
studio.py video "설명"        make one short video

Nothing here can cost money: there is no cloud engine to choose, the engine gets no keys,
and it runs without any network. If that cannot be guaranteed, it refuses to run.
"""
import argparse
import hashlib
import json
import os
import pathlib
import re
import secrets
import shutil
import signal
import subprocess
import threading
import time
import urllib.parse
import urllib.request
import zipfile

HERE = pathlib.Path(__file__).resolve().parent
HOME = pathlib.Path(os.environ.get("NEXUS_MEDIA_HOME", pathlib.Path.home() / ".nexus-media"))
GB = 1024 ** 3

ENGINE = {
    "source": "https://github.com/leejet/stable-diffusion.cpp",
    "commit": "0d314ccedb0f4c05f18da657f0955bdf84e03c80",
    "license": "MIT",
}
# Docker's own copy of the original weights. The digest fixes the exact file.
MODEL = {
    "name": "SDXL Base 1.0 (FP16)",
    "license": "CreativeML Open RAIL++-M",
    "registry": "https://registry-1.docker.io/v2/ai/stable-diffusion",
    "token": "https://auth.docker.io/token?service=registry.docker.io&scope=repository:ai/stable-diffusion:pull",
    "sha256": "2c9a05f0409d23eec5f7267c54b3b59efc214a340df2e8ace360ab621cabd172",
    "size": 6941191559,
}
DOWNLOAD_HOSTS = ("auth.docker.io", "registry-1.docker.io", "production.cloudflare.docker.com",
                  "production.cloudfront.docker.com")
NEED = {"ram": 6 * GB, "disk": 1 * GB}  # measured peak is in docs/media-studio.md

SIZES = {"square": (768, 768), "wide": (896, 512), "tall": (512, 896), "draft": (512, 512)}
# The first picture is drawn at full size, then the video is made smaller: each redraw costs minutes on a CPU.
VIDEO = {"square": (512, 512), "wide": (768, 448), "tall": (448, 768), "draft": (512, 512)}
WEIGHTS = "q8_0"     # smaller weights while running: 4.2 instead of 6.4 GB at the same speed (docs/media-studio.md)
STEPS = 18
FRAMES = 9          # pictures the model draws for one video
STRENGTH = 0.25     # how much of each one is redrawn
ZOOM = 1.05
AVOID = "blurry, text, watermark, deformed, picture frame, border"


class Refused(Exception):
    """A request that must not run. The message is shown to the user."""


# --- What may run -------------------------------------------------------------

def clean_env():
    """The engine sees no keys, proxies or tokens, whatever the caller has set."""
    return {"PATH": "/usr/local/bin:/usr/bin:/bin", "LANG": "C.UTF-8", "HOME": "/nonexistent"}


def sealed(command):
    """The same command in a network namespace that has no way out. It ends when this program ends."""
    return ["unshare", "--user", "--map-root-user", "--net", "setpriv", "--pdeathsig", "KILL", *map(str, command)]


def network_sealed():
    """True only when a sealed process was started and really had no network device but its own."""
    try:
        done = subprocess.run(sealed(["cat", "/proc/net/dev"]), env=clean_env(), capture_output=True, text=True,
                              timeout=20)
    except (OSError, subprocess.TimeoutExpired):
        return False
    devices = re.findall(r"^\s*([\w.@-]+):", done.stdout, re.M)
    return done.returncode == 0 and devices == ["lo"]


def paths(home):
    return {"engine": home / "engine" / "build" / "bin" / "sd-cli", "model": home / "model",
            "ready": home / "model.sha256", "jobs": home / "jobs"}


def check(home=None):
    home = home or HOME
    where, probe = paths(home), home
    while not probe.exists():
        probe = probe.parent
    memory = dict(re.findall(r"^(\w+):\s+(\d+) kB", pathlib.Path("/proc/meminfo").read_text(), re.M)) \
        if pathlib.Path("/proc/meminfo").exists() else {}
    gpu = []
    if shutil.which("nvidia-smi"):
        found = subprocess.run(["nvidia-smi", "--query-gpu=name,memory.total", "--format=csv,noheader"],
                               capture_output=True, text=True)
        gpu = found.stdout.strip().splitlines() if found.returncode == 0 else []
    ram, disk = int(memory.get("MemAvailable", 0)) * 1024, shutil.disk_usage(probe).free
    problems = []
    if not network_sealed():
        problems.append("외부 접속을 막은 채 실행할 수 없습니다. Linux 또는 Windows의 WSL2에서 실행해 주세요.")
    if not where["engine"].is_file() or not where["ready"].is_file() or where["ready"].read_text() != MODEL["sha256"]:
        problems.append("아직 설치하지 않았습니다. studio.py setup을 실행해 주세요.")
    if not shutil.which("ffmpeg"):
        problems.append("ffmpeg가 없습니다.")
    if ram < NEED["ram"]:
        problems.append(f"쓸 수 있는 메모리가 부족합니다({ram / GB:.1f}GB, {NEED['ram'] / GB:.0f}GB 필요).")
    if disk < NEED["disk"]:
        problems.append(f"디스크가 부족합니다({disk / GB:.1f}GB 남음).")
    return {"ok": not problems, "problems": problems, "cpu": os.cpu_count(), "ram_free_gb": round(ram / GB, 1),
            "disk_free_gb": round(disk / GB, 1), "gpu": gpu, "model": MODEL["name"], "license": MODEL["license"]}


# --- Setup --------------------------------------------------------------------

def allowed_url(url):
    part = urllib.parse.urlsplit(url)
    if part.scheme != "https" or part.hostname not in DOWNLOAD_HOSTS:
        raise Refused(f"허용하지 않은 주소입니다: {part.hostname}")
    return url


class OnlyKnownHosts(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return super().redirect_request(req, fp, code, msg, headers, allowed_url(newurl))


def fetch_model(home):
    where = paths(home)
    if where["ready"].is_file() and where["ready"].read_text() == MODEL["sha256"]:
        return
    if shutil.disk_usage(home).free < MODEL["size"] * 2 + GB:
        raise Refused("모델을 받고 풀려면 디스크에 약 15GB가 필요합니다.")
    opener = urllib.request.build_opener(OnlyKnownHosts)
    with opener.open(allowed_url(MODEL["token"]), timeout=60) as reply:
        token = json.load(reply)["token"]
    request = urllib.request.Request(allowed_url(f"{MODEL['registry']}/blobs/sha256:{MODEL['sha256']}"))
    request.add_unredirected_header("Authorization", f"Bearer {token}")
    pack, digest = home / "model.part", hashlib.sha256()
    with opener.open(request, timeout=60) as reply, pack.open("wb") as out:
        while block := reply.read(1 << 22):
            digest.update(block)
            out.write(block)
    if digest.hexdigest() != MODEL["sha256"]:
        pack.unlink()
        raise Refused("받은 모델이 원본과 달라 지웠습니다.")
    shutil.rmtree(where["model"], ignore_errors=True)
    with zipfile.ZipFile(pack) as archive:
        archive.extractall(where["model"])
    pack.unlink()
    where["ready"].write_text(MODEL["sha256"])


def build_engine(home, cuda=False):
    where, folder = paths(home), home / "engine"
    if where["engine"].is_file():
        return
    if not folder.exists():
        subprocess.run(["git", "clone", "--filter=blob:none", "--no-checkout", ENGINE["source"], folder], check=True)
    subprocess.run(["git", "-C", folder, "checkout", "-q", ENGINE["commit"]], check=True)
    subprocess.run(["git", "-C", folder, "submodule", "update", "--init", "--depth", "1", "ggml"], check=True)
    # Built without TLS, so this program could not open an https address even with a network.
    subprocess.run(["cmake", "-S", folder, "-B", folder / "build", "-DCMAKE_BUILD_TYPE=Release", "-DSD_OPENSSL=OFF",
                    "-DSD_WEBP=OFF", "-DSD_WEBM=OFF", *(["-DSD_CUDA=ON"] if cuda else [])], check=True)
    subprocess.run(["cmake", "--build", folder / "build", "--target", "sd-cli", f"-j{os.cpu_count()}"], check=True)


# --- Jobs ---------------------------------------------------------------------

def order(kind, prompt, size="square", seed=None, source=None):
    """A checked request. Every value the engine will see is decided here."""
    if not all(isinstance(v, str) for v in (kind, prompt, size)) or not isinstance(source, (str, type(None))):
        raise Refused("요청 형식이 올바르지 않습니다.")
    prompt = " ".join(prompt.split())
    if kind not in ("image", "video"):
        raise Refused("이미지나 영상만 만들 수 있습니다.")
    if not 1 <= len(prompt) <= 500:
        raise Refused("설명을 1자 이상 500자 이하로 적어 주세요.")
    if "<" in prompt:
        raise Refused("설명에 < 기호는 쓸 수 없습니다.")  # the engine reads <lora:file> as a file name
    if size not in SIZES:
        raise Refused("고를 수 없는 크기입니다.")
    if seed is None:
        seed = secrets.randbelow(2 ** 31)
    if type(seed) is not int or not 0 <= seed < 2 ** 31:
        raise Refused("시드 값이 올바르지 않습니다.")
    return {"kind": kind, "prompt": prompt, "size": size, "seed": seed, "source": source}


class Studio:
    """One job at a time: the engine already uses every core."""

    def __init__(self, home=None, run=None):
        self.home = (home or HOME).resolve()
        if any((p / ".git").exists() for p in (self.home, *self.home.parents)):
            raise Refused("결과가 GitHub에 올라갈 수 있어 저장소 안에는 저장하지 않습니다.")
        self.where = paths(self.home)
        self.where["jobs"].mkdir(parents=True, exist_ok=True)
        os.chmod(self.home, 0o700)
        self.lock, self.wake = threading.RLock(), threading.Event()
        self.child, self.current = None, None
        self.run = run or self.execute
        for job in self.list():
            if job["state"] == "running":
                self.change(job["id"], state="failed", error="프로그램이 꺼져 중단됐습니다. 다시 만들어 주세요.")

    def folder(self, number):
        if not re.fullmatch(r"[0-9]{8}-[0-9]{6}-[0-9a-f]{6}", str(number)):
            raise Refused("작업을 찾을 수 없습니다.")
        return self.where["jobs"] / number

    def get(self, number):
        try:
            return json.loads((self.folder(number) / "job.json").read_text(encoding="utf-8"))
        except FileNotFoundError:
            raise Refused("작업을 찾을 수 없습니다.") from None

    def save(self, job):
        target = self.folder(job["id"]) / "job.json"
        part = target.with_suffix(".part")
        part.write_text(json.dumps(job, ensure_ascii=False, indent=1), encoding="utf-8")
        part.replace(target)

    def change(self, number, **values):
        with self.lock:
            job = {**self.get(number), **values}
            self.save(job)
            return job

    def list(self):
        with self.lock:
            found = sorted(self.where["jobs"].glob("*/job.json"), reverse=True)
            return [json.loads(p.read_text(encoding="utf-8")) for p in found]

    def add(self, request):
        if request["source"]:
            first = self.get(request["source"])
            if first["kind"] != "image" or first["state"] != "done":
                raise Refused("완성된 이미지만 영상으로 만들 수 있습니다.")
            request = {**request, "size": first["size"]}
        number = f"{time.strftime('%Y%m%d-%H%M%S')}-{secrets.token_hex(3)}"
        with self.lock:
            if sum(j["state"] in ("queued", "running") for j in self.list()) >= 10:
                raise Refused("기다리는 작업이 많습니다. 끝난 뒤에 다시 요청해 주세요.")
            self.folder(number).mkdir()
            job = {"id": number, **request, "state": "queued", "created": time.time(), "done": 0, "total": 0}
            self.save(job)
        self.wake.set()
        return job

    def stop(self, number):
        with self.lock:
            job = self.get(number)
            if job["state"] not in ("queued", "running"):
                return job
            job = self.change(number, state="cancelled")
            if self.current == number and self.child:
                os.kill(self.child.pid, signal.SIGKILL)  # Popen.kill() would reap it before wait4
            return job

    def remove(self, number):
        with self.lock:
            if self.get(number)["state"] in ("queued", "running"):
                raise Refused("진행 중인 작업은 먼저 멈춰 주세요.")
            shutil.rmtree(self.folder(number))

    def work(self, once=False):
        """Runs queued jobs in the order they were asked for."""
        while True:
            self.wake.clear()
            waiting = [j for j in reversed(self.list()) if j["state"] == "queued"]
            for job in waiting:
                self.one(job["id"])
            if once and not waiting:
                return
            if not once and not waiting:
                self.wake.wait()

    def one(self, number):
        with self.lock:
            job = self.get(number)
            if job["state"] != "queued":
                return
            job = self.change(number, state="running", started=time.time())
            self.current = number
        try:
            ready = check(self.home)
            if self.run == self.execute and not ready["ok"]:
                raise Refused(" ".join(ready["problems"]))
            result = self.run(job)
            end = {"state": "done", "result": result}
        except Refused as error:
            end = {"state": "failed", "error": str(error)}
        except Exception as error:  # the queue must outlive any single job
            end = {"state": "failed", "error": f"만드는 중 오류가 났습니다({type(error).__name__})."}
        with self.lock:
            self.current = None
            if self.get(number)["state"] == "running":
                self.change(number, finished=time.time(), **end)

    # --- The engine -----------------------------------------------------------

    def call(self, job, command, advance=False):
        """Runs one sealed program, keeps its log and counts finished steps."""
        log = self.folder(job["id"]) / "log.txt"
        with self.lock:
            if self.get(job["id"])["state"] != "running":
                raise Refused("멈췄습니다.")
            self.child = subprocess.Popen(sealed(command), env=clean_env(), stdin=subprocess.DEVNULL,
                                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, cwd=self.folder(job["id"]))
        child, before, line = self.child, self.get(job["id"])["done"], b""
        with log.open("ab") as out:
            while block := os.read(child.stdout.fileno(), 65536):
                *lines, line = re.split(rb"[\r\n]", line + block)
                # The engine ends a progress line only when the next one starts, so the open line counts too.
                steps = re.findall(rb"\|\s*(\d+)/\d+ -\s+[\d.]+(?:s/it|it/s)", b"\n".join([*lines, line]))
                if steps and advance:
                    self.change(job["id"], done=before + int(steps[-1]))
                out.writelines(text + b"\n" for text in lines if text.strip())
                out.flush()
        child.stdout.close()
        # wait4 reports this child's own peak memory.
        _, status, usage = os.wait4(child.pid, 0)
        child.returncode = os.waitstatus_to_exitcode(status)
        with self.lock:
            self.child = None
            if child.returncode:
                killed = child.returncode == -signal.SIGKILL and self.get(job["id"])["state"] == "running"
                raise Refused("메모리가 부족해 멈춘 것으로 보입니다." if killed else "엔진이 오류로 멈췄습니다.")
            job_now = self.get(job["id"])
            self.change(job["id"], peak_ram_gb=max(job_now.get("peak_ram_gb", 0), round(usage.ru_maxrss * 1024 / GB, 2)))

    def draw(self, job, out, steps, extra=(), sizes=SIZES):
        width, height = sizes[job["size"]]
        self.call(job, [self.where["engine"], "-m", self.where["model"], "--type", WEIGHTS, "-p", job["prompt"], "-n", AVOID,
                        "-W", width, "-H", height, "--steps", steps, "--cfg-scale", 6, "--sampling-method", "dpm++2m",
                        "--scheduler", "karras", "--seed", job["seed"], "--diffusion-fa", "-t", os.cpu_count(),
                        "--disable-image-metadata", "-o", out, *extra], advance=True)
        if not (self.folder(job["id"]) / out).is_file():
            raise Refused("엔진이 결과를 만들지 않았습니다.")

    def execute(self, job):
        folder, video = self.folder(job["id"]), job["kind"] == "video"
        redraw = 10  # the engine runs only the last part of these, plus one
        per = int(redraw * STRENGTH) + 1
        first = 0 if job["source"] else STEPS
        self.change(job["id"], total=first + (per * (FRAMES - 1) if video else 0))
        if not video:
            self.draw(job, "result.png", STEPS)
            return "result.png"
        if job["source"]:
            shutil.copy(self.folder(job["source"]) / "result.png", folder / "first.png")
        else:
            self.draw(job, "first.png", STEPS)
        width, height = VIDEO[job["size"]]
        for i in range(FRAMES):
            # Always cut from the first picture: redrawing a redrawn one blurs a little more each time.
            cut = f"crop=iw/{ZOOM ** i:.4f}:ih/{ZOOM ** i:.4f}," if i else ""
            self.call(job, ["ffmpeg", "-v", "error", "-y", "-i", "first.png", "-vf",
                            f"{cut}scale={width}:{height}:force_original_aspect_ratio=increase:flags=lanczos,"
                            f"crop={width}:{height}", "in.png" if i else "f000.png"])
            if i:
                self.draw(job, f"f{i:03}.png", redraw, ["-i", "in.png", "--strength", STRENGTH], VIDEO)
        self.call(job, ["ffmpeg", "-v", "error", "-y", "-framerate", 2, "-i", "f%03d.png", "-vf",
                        "tpad=stop_mode=clone:stop_duration=0.5,minterpolate=fps=24:mi_mode=mci:mc_mode=aobmc:vsbmc=1",
                        "-c:v", "libx264", "-crf", 18, "-pix_fmt", "yuv420p", "-movflags", "+faststart", "result.mp4"])
        return "result.mp4"


def main():
    top = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = top.add_subparsers(dest="command", required=True)
    sub.add_parser("setup").add_argument("--cuda", action="store_true", help="NVIDIA GPU로 빌드")
    sub.add_parser("check")
    for kind in ("image", "video"):
        one = sub.add_parser(kind)
        one.add_argument("prompt")
        one.add_argument("--size", choices=SIZES, default="square")
        one.add_argument("--seed", type=int)
        if kind == "video":
            one.add_argument("--source", help="시작할 이미지의 작업 번호")
    args = top.parse_args()
    try:
        if args.command == "setup":
            HOME.mkdir(parents=True, exist_ok=True)
            build_engine(HOME, args.cuda)
            fetch_model(HOME)
        if args.command in ("setup", "check"):
            print(json.dumps(check(), ensure_ascii=False, indent=1))
            return
        studio = Studio()
        job = studio.add(order(args.command, args.prompt, args.size, args.seed, getattr(args, "source", None)))
        studio.one(job["id"])
        job = studio.get(job["id"])
        print(json.dumps(job, ensure_ascii=False, indent=1))
        if job["state"] != "done":
            raise SystemExit(1)
    except Refused as error:
        raise SystemExit(str(error))


if __name__ == "__main__":
    main()
