import json
import pathlib
import sys
import unittest

ROOT = pathlib.Path(__file__).parents[1]
sys.path[:0] = [str(ROOT / "tests"), str(ROOT / "prototypes" / "video-knowledge-archive")]
import analyze  # noqa: E402
import archive  # noqa: E402
import evidence  # noqa: E402
import gemini_relay  # noqa: E402
from test_video_archive import APP, DEMO, Case, Reply  # noqa: E402

SPOKEN = {"language": "en", "unsure": ["guys가 코끼리를 가리키는지"], "screen": [{"at": "00:03", "text": "San Diego Zoo"}, {"at": "00:04", "text": "Z"}],
          "lines": [{"at": "00:01", "original": "Here we are in front of the elephants.", "korean": "코끼리 앞에 왔습니다."},
                    {"at": "00:08", "original": "They have long fronts.", "korean": "앞쪽이 깁니다."}]}
HEARD = {"lines": [{"at": "00:01", "text": "here we are, in front of the elephants"}, {"at": "00:08", "text": "They have really, really long trunks."},
                   {"at": "00:16", "text": "And that's pretty much all there is to say."}]}


def answers(speech=SPOKEN, sound=HEARD, screen="SAN DIEGO ZOO 1916"):
    asked = []

    def ask(kind, question):
        asked.append(kind)
        got = sound if kind == "sound" else speech if question == evidence.SPEECH else screen
        if isinstance(got, Exception):
            raise got
        return got if type(got) is str else f"```json\n{json.dumps(got)}\n```", "m", None
    return ask, asked


class Evidence(unittest.TestCase):
    def test_a_misheard_and_a_missing_sentence_show(self):
        ask, asked = answers()
        got = evidence.collect(ask, 19)
        archive.check(got, "evidence")
        self.assertEqual(asked, ["clip:0-19", "sound", "clip:2-5"])
        self.assertEqual([x["heard"] for x in got["lines"]], [True, False])
        self.assertEqual([x["at"] for x in got["missed"]], ["00:08", "00:16"])
        # One letter proves nothing, so it is not asked about.
        self.assertEqual([x["check"] for x in got["screen"]], ["confirmed", "unchecked"])
        self.assertEqual(got["trouble"], [])

    def test_text_that_is_not_there_again_is_not_confirmed(self):
        self.assertEqual(evidence.collect(answers(screen="없음")[0], 19)["screen"][0]["check"], "unconfirmed")

    def test_lines_are_compared_one_by_one(self):
        seen = "00:01 클로드 코드 깔았으면, 클로드 코드 무조건 깔 스킬 5개"
        for shown, result in (("무조건 깔 스킬 5개\n클로드 코드 깔았으면", "confirmed"), ("클로드 코드 무조건 깔 스킬 5개\nClaude Code", "partly"),
                              ("3 / 5 휴머나이저\nAI 티", "unconfirmed")):
            self.assertEqual(evidence.again(shown, seen), result, shown)

    def test_nearly_the_same(self):
        for part, whole, same in (("휴머나이저 스킬", "3/5 휴머니이저 스킬 소개", True), ("클로드", "클로바", False), ("90점 나왔어요", "전혀 다른 말입니다", False),
                                  ("They have long fronts.", "They have really, really long trunks.", False), ("!!", "가", False)):
            self.assertIs(evidence.near(part, whole), same, part)

    def test_each_failure_is_named_and_keeps_the_rest(self):
        bad = archive.Bad
        got = evidence.collect(answers(speech=bad("rate_limit"))[0], 19)
        self.assertEqual((got["trouble"], got["lines"], got["calls"]), (["speech:rate_limit"], [], []))
        got = evidence.collect(answers(sound=bad("unreachable"))[0], 19)
        self.assertEqual((got["trouble"], [x["heard"] for x in got["lines"]]), (["sound:unreachable"], [False, False]))
        self.assertEqual(evidence.collect(answers(speech="말로 답함")[0], 19)["trouble"], ["speech:bad_answer"])
        got = evidence.collect(answers(screen=bad("daily_limit"))[0], 19)
        self.assertEqual((got["trouble"], got["screen"][0]["check"], len(got["lines"])), (["screen:daily_limit"], "unchecked", 2))

    def test_nothing_is_asked_without_a_length_or_when_too_long(self):
        for until, why in ((None, "no_length"), (601, "too_long")):
            ask, asked = answers()
            self.assertEqual((evidence.collect(ask, until)["trouble"], asked), ([why], []))

    def test_at_most_three_moments_from_start_to_end(self):
        screen = [{"at": f"00:{n:02}", "text": f"화면 글자 번호 {n}"} for n in range(10)] + [{"at": "00:59", "text": "영상이 끝난 뒤의 글자"}]
        _, asked = got = answers(speech={**SPOKEN, "screen": screen})
        evidence.collect(got[0], 19)
        self.assertEqual(asked[2:], ["clip:0-2", "clip:3-6", "clip:8-11"])


class Kept(Case):
    URL = "https://www.youtube.com/watch?v=jNQXAC9IVRw"

    def relay(self, limit=20, overloaded=False):
        real = json.loads((APP / "public-test" / "WP6g1zump_o.json").read_text(encoding="utf-8"))["parts"][0]["content"]
        ask, _ = answers()
        sent = []

        def send(req, ref):
            sent.append((req["kind"], req["model"]))
            if overloaded and req["kind"] == "clip:0-19" and req["model"] == "gemini-3.7-flash":
                return {"state": "failed", "reason": "HTTP 503", "run": "r"}
            text = json.dumps(real) if req["kind"] == "video" else ask(req["kind"], evidence.SPEECH if req["kind"] == "clip:0-19" else "")[0]
            return {"state": "answered", "text": text, "request": req, "run": "https://example.com/run", "evidence": {"tokens_by_modality": {"video": 9}}}
        key = self.store.add(self.URL)["id"]
        self.store.begin(key)
        error = analyze.run(self.store, gemini_relay.Relay(send=send, deep=True), key, limit=limit)
        return error, sent, key

    def test_stored_shown_found_and_moved(self):
        error, sent, key = self.relay()
        self.assertEqual((error, [k for k, _ in sent]), (None, ["video", "clip:0-19", "sound", "clip:2-5"]))
        self.assertEqual(sent[1][1], "gemini-3.7-flash")
        again = archive.Archive(self.path)
        shown = again.get(key)["analysis"]["evidence"]
        self.assertEqual(shown["lines"][1]["link"], f"{self.URL}&t=8s")
        for words in ("코끼리 앞에", "in front of", "san diego"):
            self.assertEqual(len(again.find(words)["videos"]), 1, words)
        self.assertEqual(again.packet(key)["analysis"]["evidence"]["language"], "en")
        backup = json.loads(json.dumps(again.export()))
        again.delete(key)
        again.load(backup)
        self.assertEqual(again.get(key)["analysis"]["evidence"], shown)

    def test_overload_uses_the_other_model_and_is_counted(self):
        error, sent, key = self.relay(overloaded=True, limit=5)
        self.assertEqual((error, len(sent)), (None, 5))
        self.assertEqual(self.store.get(key)["analysis"]["evidence"]["calls"][0]["model"], "gemini-3.5-flash-lite")

    def test_daily_limit_keeps_the_analysis(self):
        error, sent, key = self.relay(limit=2)
        self.assertEqual((error, len(sent)), (None, 2))
        self.assertEqual(self.store.get(key)["analysis"]["evidence"]["trouble"], ["sound:daily_limit", "screen:daily_limit"])

    def test_own_key_sends_the_same_three_kinds(self):
        content = json.loads((APP / "synthetic" / "health.json").read_text(encoding="utf-8"))["parts"][0]["content"]
        gemini, seen, reply = analyze.Gemini(deep=True), [], answers()[0]

        def ask(video, text, rules=None, shape=None):
            how = video["processing"]
            seen.append(how)
            if rules is None:
                return Reply(json.dumps(content))
            return Reply(reply("sound" if "content_layers" in how else "clip", rules)[0])
        gemini.ask, gemini.ready = ask, lambda url: None
        key = self.store.add(DEMO % 1, 19)["id"]
        self.store.begin(key)
        self.assertIsNone(analyze.run(self.store, gemini, key))
        self.assertEqual(seen[1:], [{"type": "static", "start_offset": "0s", "end_offset": "19s"}, {"type": "static", "content_layers": ["audio"]},
                                    {"type": "static", "start_offset": "2s", "end_offset": "5s"}])
        self.assertEqual(self.store.get(key)["analysis"]["evidence"]["lines"][0]["korean"], "코끼리 앞에 왔습니다.")

    def test_questions_fit_the_relay(self):
        for kind, question in (("clip:0-19", evidence.SPEECH), ("sound", evidence.SOUND), ("clip:2-5", evidence.BLIND)):
            gemini_relay.actions.request(kind, question, self.URL)


if __name__ == "__main__":
    unittest.main()
