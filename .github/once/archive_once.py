"""One-off for #98: the archive's own code against the real Gemini, with one public 49-second video."""
import json, os, pathlib, sys, time
sys.path.insert(0, "prototypes/video-knowledge-archive")
import analyze, archive
URL = "https://www.youtube.com/watch?v=WP6g1zump_o"


class Loud(analyze.Gemini):
    def ask(self, video, text):
        at = time.time()
        try:
            reply = super().ask(video, text)
        except Exception as error:
            print("ERROR", type(error).__name__, getattr(error, "status_code", None), str(error)[:600], flush=True)
            raise
        print("REPLY", reply.status, f"{time.time() - at:.0f}s", getattr(reply, "usage", None), flush=True)
        print("RAW", (reply.output_text or "")[:200].replace("\n", " "), flush=True)
        return reply


def go(name, duration, section):
    analyze.SECTION = section
    path = pathlib.Path(os.environ["RUNNER_TEMP"]) / f"{name}.db"
    store = archive.Archive(path)
    key = store.add(URL, duration)["id"]
    store.begin(key)
    print(f"== {name}: error={analyze.run(store, Loud(), key, limit=4)}", flush=True)
    made = archive.Archive(path).latest(key)  # reopened, as after a restart
    print(json.dumps(made, ensure_ascii=False, indent=1), flush=True)
    if made:
        view = archive.Archive(path).find("클로드")["videos"]
        print("search '클로드':", len(view), "state:", view and view[0]["state"], flush=True)
        print("packet:", archive.Archive(path).packet(key)["schema"], flush=True)
        copy = archive.Archive(path.with_suffix(".copy.db"))
        copy.restore(store.export())
        print("restored equal:", copy.latest(key) == made, flush=True)


go("whole", None, 1800)
go("sections", 49, 25)
