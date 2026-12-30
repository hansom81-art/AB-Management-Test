// The archive's records in the owner's private sheet: the real server code and the real rules over a stand-in for Google (#347).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { records } from "../prototypes/video-knowledge-archive/firebase/web/records.js";
import { sheetStore } from "../prototypes/video-knowledge-archive/sheet/store.js";
import made from "./video_sheet_world.cjs";

const { world, build, OWNER, OTHER } = made, code = build();
const LINK = "https://www.youtube.com/watch?v=SYNTH-demo1", ID = "yt-SYNTH-demo1", SECRET = "합성비밀문장가나다";
const ready = () => { const w = world(code); w.as(OWNER).setup(); return w; };
const screen = (w, who = OWNER) => { const { answer } = records(sheetStore(w.call(who)), "private"); return (path, method = "GET", body) => answer(path, method, body); };
const refused = (work, code) => assert.rejects(work, e => (assert.equal(e.code, code), true));
const analysis = (url, title, more = {}) => ({ schema: "video-analysis/1", synthetic: true, url, provider: "mock", model: "none", prompt: "test/1", analyzed_at: "2026-12-30T00:00:00Z",
  duration: 60, parts: [{ start: 0, end: 60, content: { title, summary: `${SECRET} 요약`, category: "기타", tags: ["합성"], topics: [], people: [], unverified: [],
    moments: [{ at: "0:01", text: "첫 장면" }], claims: [{ text: "합성 주장", by: "", at: null, health: false }], basis: { frames: true, audio: true }, ...more } }] });
const many = (n, analyses) => ({ schema: "video-archive/1", exported_at: "x", videos: Array.from({ length: n }, (_, i) => {
  const url = `https://www.youtube.com/watch?v=SYNTH${String(i).padStart(6, "0")}`;
  return { url, duration: null, added: `2026-01-01T00:${String(Math.floor(i / 60)).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}+00:00`, edit: { title: `[가상] ${i}번` },
    analyses: analyses ? [{ analysis: analysis(url, `[가상] ${i}`), review: null }] : [] };
}) });

test("setup makes one sheet, once, and the script asks for no more than its own files", () => {
  const w = ready();
  assert.match(w.as(OWNER).setup(), /이미/);
  assert.equal(w.created, 1);
  const manifest = JSON.parse(fs.readFileSync("prototypes/video-knowledge-archive/sheet/appsscript.json"));
  assert.deepEqual(manifest.oauthScopes.map(s => s.split("/").pop()), ["drive.file", "userinfo.email"]);
  assert.deepEqual(manifest.webapp, { access: "MYSELF", executeAs: "USER_DEPLOYING" });
  assert.doesNotMatch(code.replace(/^const PAGE = .*$/m, ""), /UrlFetchApp|newTrigger|MailApp|DriveApp|addEditor|setSharing|Permissions/);
});

test("registering twice, or from two screens at once, is one record", async () => {
  const w = ready(), one = screen(w), two = screen(w);
  assert.deepEqual(await one("videos", "POST", { url: "https://youtu.be/SYNTH-demo1?si=abc" }), { id: ID, created: true });
  assert.deepEqual(await two("videos", "POST", { url: LINK }), { id: ID, created: false });
  // The other screen saves the same video just before this one's request arrives.
  const url = "https://www.youtube.com/watch?v=SYNTH-both1", call = w.call(OWNER);
  let first = true;
  const late = records(sheetStore(async (name, ...args) => {
    if (name === "bchWrite" && first) { first = false; assert.equal((await two("videos", "POST", { url })).created, true); }
    return call(name, ...args);
  }), "private");
  assert.equal((await late.answer("videos", "POST", { url })).created, false);
  assert.deepEqual(w.keys(0), [ID, "yt-SYNTH-both1"]);
  // Two different corrections at the same moment are both kept.
  await Promise.all([one(`videos/${ID}`, "PATCH", { note: "메모" }), two(`videos/${ID}`, "PATCH", { interest: 3 })]);
  const got = await one(`videos/${ID}`);
  assert.deepEqual([got.note, got.interest, got.provider], ["메모", 3, "private"]);
});

test("analyses, reviews, search and a restart follow the archive's own rules", async () => {
  const w = ready(), ask = screen(w), body = analysis(LINK, "=1+1");
  assert.equal((await ask("import", "POST", body)).created, true);
  assert.equal((await ask("import", "POST", { ...body, analyzed_at: "later" })).created, false);
  const { answer } = await ask(`videos/${ID}/packet`);
  await refused(ask("import", "POST", { ...answer, reviewer: "사용자" }), "reviewer");
  await refused(ask("import", "POST", { ...answer, analysis: "0".repeat(64) }), "stale");
  assert.equal((await ask(`videos/${ID}/decision`, "POST", { decision: "approved" })).state, "approved");
  await ask("import", "POST", analysis("https://www.youtube.com/watch?v=SYNTH-blind", "안 봄", { basis: { frames: false, audio: false } }));
  await refused(ask("videos/yt-SYNTH-blind/decision", "POST", { decision: "approved" }), "no_original");
  const held = await ask("import", "POST", analysis(null, "주소 없음"));
  assert.match(held.id, /^held-/);
  assert.equal((await ask(`videos/${held.id}/url`, "POST", { url: "https://www.youtube.com/watch?v=SYNTH-held1" })).id, "yt-SYNTH-held1");
  await refused(ask(`videos/${ID}/analyze`, "POST", {}), "not_analysing");
  const again = screen(w); // Every call is a new run of the script, and this is a new page.
  assert.deepEqual((await again(`videos?q=${encodeURIComponent(`${SECRET} =1+1`)}`)).videos.map(v => [v.id, v.title, v.state]), [[ID, "=1+1", "approved"]]);
  assert.equal((await again(`videos?q=${encodeURIComponent(SECRET)}`)).videos.length, 3);
});

test("deleting takes every word along, and the last row can go", async () => {
  const w = ready(), ask = screen(w);
  w.tabs.forEach(t => { t.rows.length = 2; }); // As small as a tab gets.
  for (let n = 0; n < 3; n += 1) {
    await ask("import", "POST", analysis(LINK, "가"));
    await ask("import", "POST", analysis(LINK, "나"));
    await ask(`videos/${ID}`, "PATCH", { note: SECRET });
    assert.equal(w.keys(1).length, 2);
    await ask(`videos/${ID}`, "DELETE");
    assert.deepEqual([w.keys(0), w.keys(1)], [[], []]);
    assert.doesNotMatch(w.text(), /합성|SYNTH/);
  }
  await refused(ask(`videos/${ID}`), "not_found");
});

test("a lost answer, a full stop half way and a busy sheet never leave half a change", async () => {
  const w = ready(), ask = screen(w);
  w.lose = true;
  assert.equal((await ask("videos", "POST", { url: LINK })).created, true); // Read back, so it is known to be there.
  w.before = () => { throw new Error("Service unavailable"); };
  const before = w.text();
  await refused(ask("import", "POST", analysis(LINK, "가")), "offline");
  assert.equal(w.text(), before);
  w.locked = true;
  await refused(ask("videos"), "busy");
  w.locked = false;
  const raw = sent => JSON.parse(w.run(OWNER, "bchWrite", [JSON.stringify(sent)]));
  const child = `${ID}/${"a".repeat(64)}`;
  assert.equal(raw({ reads: {}, writes: { [`yt-SYNTH-none1/${"a".repeat(64)}`]: "{}" } }).error, "internal"); // no such video
  assert.equal(raw({ reads: {}, writes: { [child]: "{}" } }).ok, true);
  assert.equal(raw({ reads: {}, writes: { [ID]: null } }).error, "internal"); // its analysis would be left behind
  assert.equal(raw({ reads: { [ID]: "old" }, writes: { [ID]: "{}" } }).changed, true);
  for (const writes of [{ "../x": "{}" }, { [ID]: "[]" }]) assert.equal(raw({ reads: {}, writes }).error, "internal");
});

test("nobody but the owner, and Google's own words are not passed on", async () => {
  const w = ready(), ask = screen(w);
  await ask("import", "POST", analysis(LINK, "가"));
  const before = w.text(), google = w.google;
  for (const who of ["", OTHER]) for (const [name, ...args] of [["bchRead", JSON.stringify([ID])], ["bchPage", 0, 2, ""], ["bchWrite", JSON.stringify({ reads: {}, writes: { [ID]: null } })]])
    assert.deepEqual(JSON.parse(w.run(who, name, args)), { error: "refused" });
  assert.deepEqual([w.text(), w.google], [before, google], "the sheet was not even opened");
  // Deployed by mistake so that it runs as whoever visits: refused as well.
  assert.deepEqual(JSON.parse(w.as(OTHER, OTHER).bchPage(0, 2, "")), { error: "refused" });
  assert.deepEqual(JSON.parse(world(code).as(OWNER).bchPage(0, 2, "")), { error: "refused" }, "before setup");
  const page = w.as(OTHER).doGet().html;
  for (const word of [SECRET, "SYNTH-demo1", "SYNTHETIC", OWNER]) assert.ok(!page.includes(word), word);
  w.props.sheet = "GONE";
  assert.deepEqual(JSON.parse(w.run(OWNER, "bchPage", [0, 2, ""])), { error: "offline" });
});

test("a sheet changed by hand is not guessed at", async () => {
  const w = ready(), ask = screen(w);
  await ask("videos", "POST", { url: LINK });
  w.tabs[0].rows.splice(1, 0, []); // An empty row does no harm.
  assert.equal((await ask(`videos/${ID}`)).id, ID);
  await ask(`videos/${ID}`, "PATCH", { note: "x" });
  assert.deepEqual(w.keys(0), [ID]);
  w.tabs[0].rows[5] = [...w.tabs[0].rows[2]];
  await refused(ask("videos"), "sheet");
});

test("the largest document comes back whole, letters outside the first plane too", async () => {
  const w = ready(), ask = screen(w), body = analysis(LINK, "큰 자료");
  body.parts[0].content.topics = Array.from({ length: 12 }, () => ({ title: "x", points: Array.from({ length: 12 }, () => "😀\"\\가".repeat(125)) }));
  assert.equal((await ask("import", "POST", body)).created, true);
  assert.deepEqual((await ask("export")).videos[0].analyses[0].analysis, body);
  // The store by itself, at its limit.
  const big = { body: `${"😀\"".repeat(150_000)}끝` }, store = sheetStore(w.call(OWNER)), key = ["videos", ID, "analyses", "b".repeat(64)];
  await store.change(async tx => { await tx.get(key); tx.set(key, big); });
  assert.deepEqual(await store.get(key), big);
  await store.change(async tx => { await tx.get(key); tx.set(key, { body: "짧게" }); }); // Nothing of the longer one stays behind.
  assert.deepEqual(await store.get(key), { body: "짧게" });
});

test("a backup goes in and out, to this sheet and to the program on this computer, in few requests", async () => {
  const w = ready(), ask = screen(w), backup = many(300, true);
  assert.deepEqual(await ask("import", "POST", backup), { kind: "video-archive/1", created: 300, total: 300, unapproved: 0 });
  const put = w.calls.splice(0).length;
  await ask(`videos/yt-SYNTH000007/decision`, "POST", { decision: "approved" });
  w.calls.length = 0;
  const out = await ask("export"), read = w.calls.splice(0).length;
  await ask("videos");
  console.log(`300 videos: ${put} requests to put in, ${read} to take out, ${w.calls.length} for the list`);
  assert.ok(put <= 40 && read <= 10 && w.calls.length <= 2);
  assert.equal(out.videos.length, 300);
  assert.equal((await ask("import", "POST", out)).created, 0);

  const other = ready(), there = screen(other);
  assert.equal((await there("import", "POST", out)).created, 300);
  const same = ({ exported_at, ...x }) => x;
  assert.deepEqual(same(await there("export")), same(out));
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "video-sheet-"));
  try {
    fs.writeFileSync(path.join(folder, "b.json"), JSON.stringify(out));
    const back = JSON.parse(execFileSync("python3", ["-c", `
import json, sys
sys.path.insert(0, "prototypes/video-knowledge-archive")
import archive
s = archive.Archive(sys.argv[1] + "/a.db")
done = s.load(json.load(open(sys.argv[1] + "/b.json", encoding="utf-8")))
print(json.dumps([done["created"], done["unapproved"], [v["id"] for v in s.find("", "", "", "approved")["videos"]], s.export()]))`, folder], { maxBuffer: 1e8, env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" } }));
    assert.deepEqual(back.slice(0, 3), [300, 0, ["yt-SYNTH000007"]]);
    assert.equal((await screen(ready())("import", "POST", back[3])).created, 300, "and back again");
  } finally { fs.rmSync(folder, { recursive: true }); }
});

test("a backup that stops half way can be put in again", async () => {
  const w = ready(), call = w.call(OWNER);
  let writes = 0;
  const ask = records(sheetStore((name, ...args) => name === "bchWrite" && (writes += 1) === 2 ? Promise.reject(Object.assign(new Error("offline"), { code: "offline" })) : call(name, ...args)), "private").answer;
  await refused(ask("import", "POST", many(120, true)), "offline");
  assert.equal(w.keys(0).length, 50);
  assert.equal(w.keys(1).length, 50, "a video and its analysis go together");
  assert.equal((await ask("import", "POST", many(120, true))).created, 70);
});
