// The archive's records in the owner's private sheet: the real server code and the real rules over a stand-in for Google (#347).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fingerprint, identify, packet, sha } from "../prototypes/video-knowledge-archive/firebase/web/model.js";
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
  await ask("import", "POST", analysis(LINK, "가"));
  assert.equal(raw({ reads: {}, writes: { [`yt-SYNTH-none1/${"a".repeat(64)}`]: "{}" } }).error, "internal"); // no such video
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
  const store = sheetStore(w.call(OWNER)), key = ["videos", ID], small = await store.get(key), big = { ...small, edit: { note: `${"😀\"".repeat(150_000)}끝` } };
  for (const d of [big, small]) { // Nothing of the longer one stays behind.
    await store.change(async tx => { await tx.get(key); tx.set(key, d); });
    assert.deepEqual(await store.get(key), d);
  }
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

// Not through the screen: bchWrite called with whatever somebody likes, with the right marks. The rules are those of firestore.rules and archive.py.
const reach = w => {
  const docs = () => Object.fromEntries(w.tabs.flatMap(t => t.rows.slice(1)).filter(r => r.length).map(r => [r[0], JSON.parse(r.slice(2).join(""))]));
  const marks = () => Object.fromEntries(w.tabs.flatMap(t => t.rows.slice(1)).filter(r => r.length).map(r => [r[0], r[1]]));
  const send = writes => JSON.parse(w.run(OWNER, "bchWrite", [JSON.stringify({ reads: marks(), writes: Object.fromEntries(Object.entries(writes).map(([k, d]) => [k, d && JSON.stringify(d)])) })]));
  const refuses = (writes, code, why) => {
    const before = w.text();
    assert.deepEqual(send(writes), { error: code }, why);
    assert.equal(w.text(), before, `${why}: something was written`);
  };
  return { docs, send, refuses };
};
const approval = (id, hash, body) => ({ ...packet(id, hash, body).answer, decision: "approved" });
const stated = (video, state, more = {}) => ({ ...video, ...more, card: { ...video.card, ...more.card, made: { ...video.card.made, state, newer: null } } });

test("past the screen: an approval needs the newest analysis, its video and picture or sound", async () => {
  const w = ready(), ask = screen(w), { docs, refuses, send } = reach(w);
  const body = analysis(LINK, "가"), hash = await fingerprint(body), key = `${ID}/${hash}`;
  await ask("import", "POST", body);
  const video = docs()[ID], filed = docs()[key], good = approval(ID, hash, body), yes = stated(video, "approved");
  const signed = review => ({ [key]: { ...filed, review }, [ID]: yes });
  refuses(signed({ ...good, video: "yt-SYNTH-other" }), "stale", "another video");
  refuses(signed({ ...good, analysis: "0".repeat(64) }), "stale", "another analysis");
  refuses({ [key]: { ...filed, review: { ...good, decision: "yes" } }, [ID]: stated(video, "yes") }, "internal", "an unknown decision");
  refuses(signed({ ...good, extra: 1 }), "internal", "an unknown field");
  refuses(signed({ ...good, reviewer: " " }), "internal", "nobody");
  refuses(signed({ ...good, reviewer: "GPT (파일로 받음, 작성자 미확인, 원본 미열람)" }), "no_original", "a reviewer who did not open the video");
  refuses(signed({ ...good, claims: [{ id: "0-9", check: "unverified", source: null }] }), "internal", "a claim that is not there");
  refuses(signed({ ...good, claims: [{ id: "0-0", check: "supported", source: null }] }), "no_source", "a claim confirmed by nothing");
  refuses(signed({ ...good, claims: [{ id: "0-0", check: "supported", source: "javascript:x" }] }), "no_source", "a source that is no address");
  refuses({ [key]: { ...filed, review: good } }, "internal", "the list's copy left as it was");
  refuses({ [ID]: yes }, "internal", "only the list says approved");

  // Nothing seen or heard: refused, also when the analysis' own field claims otherwise.
  const other = "https://www.youtube.com/watch?v=SYNTH-blind", blind = analysis(other, "안 봄", { basis: { frames: false, audio: false } }), at = await fingerprint(blind), dark = `yt-SYNTH-blind/${at}`;
  await ask("import", "POST", blind);
  const unseen = docs()["yt-SYNTH-blind"];
  refuses({ [dark]: { ...docs()[dark], review: approval("yt-SYNTH-blind", at, blind) }, "yt-SYNTH-blind": stated(unseen, "approved") }, "no_original", "not observed");
  refuses({ [dark]: { ...docs()[dark], observed: true, review: approval("yt-SYNTH-blind", at, blind) }, "yt-SYNTH-blind": stated(unseen, "approved") }, "internal", "observed was changed");
  // No address: nothing it could have been compared with.
  const loose = analysis(null, "주소 없음"), name = await fingerprint(loose), { id: held } = await ask("import", "POST", loose);
  refuses({ [`${held}/${name}`]: { ...docs()[`${held}/${name}`], review: approval(held, name, loose) }, [held]: stated(docs()[held], "held") }, "no_url", "held");

  // What is right goes through, a rejection of what nobody saw as well.
  assert.deepEqual(send(signed({ ...good, claims: [{ id: "0-0", check: "supported", source: "https://example.com/a" }] })), { ok: true });
  assert.equal((await ask(`videos/${ID}`)).state, "approved");
  assert.equal((await ask("videos/yt-SYNTH-blind/decision", "POST", { decision: "rejected" })).state, "rejected");
  refuses({ [key]: { ...docs()[key], review: null }, [ID]: stated(video, "pending") }, "internal", "a review taken back");

  // After a newer analysis the older one can be neither reviewed nor made the newest again.
  await ask("import", "POST", analysis(LINK, "나"));
  const now = docs()[ID], [old, next] = now.card.order;
  const late = { ...docs()[key], review: { ...good, decision: "rejected" } };
  refuses({ [key]: late, [ID]: stated(now, "pending") }, "stale", "the older one");
  refuses({ [key]: late, [ID]: { ...now, latest: old } }, "stale", "the older one, called the newest in the same request");
  refuses({ [ID]: { ...stated(now, "approved"), latest: old, card: { ...stated(now, "approved").card, order: [next, old] } } }, "internal", "the order turned round");
  refuses({ [ID]: { ...now, latest: old } }, "internal", "latest alone");
  refuses({ [ID]: stated(now, "approved") }, "internal", "the list hides that a newer one waits");
  assert.equal((await ask(`videos/${ID}`)).newer, "pending", "the approved one stays on screen");
});

test("past the screen: what was analysed, and of which video, never changes", async () => {
  const w = ready(), ask = screen(w), { docs, refuses, send } = reach(w);
  const body = analysis(LINK, "가"), hash = await fingerprint(body), key = `${ID}/${hash}`;
  await ask("import", "POST", body);
  const video = docs()[ID], filed = docs()[key], swapped = analysis(LINK, "바꿈"), name = await fingerprint(swapped);
  refuses({ [key]: { ...filed, body: JSON.stringify(swapped) }, [ID]: video }, "internal", "another body");
  refuses({ [key]: { ...filed, body: JSON.stringify({ ...body, analyzed_at: "2020-01-01T00:00:00Z" }) }, [ID]: video }, "internal", "a date that the hash leaves out");
  refuses({ [key]: null, [ID]: { ...video, latest: null, card: { ...video.card, order: [] } } }, "internal", "an analysis taken out alone");
  refuses({ [key]: null }, "internal", "an analysis taken out without its video");
  refuses({ [ID]: { ...video, url: "https://www.youtube.com/watch?v=SYNTH-other" } }, "internal", "another address");
  refuses({ [ID]: { ...video, added: "2020-01-01" } }, "internal", "another date");
  refuses({ [ID]: { ...video, extra: 1 } }, "internal", "an unknown field");
  const more = (hashes, latest) => ({ ...video, latest, card: { ...video.card, order: [hash, ...hashes] } });
  const fresh = b => ({ body: JSON.stringify(b), observed: true, review: null });
  refuses({ [`${ID}/${"a".repeat(64)}`]: fresh(swapped), [ID]: more(["a".repeat(64)], "a".repeat(64)) }, "internal", "a made up name");
  refuses({ [`${ID}/${name}`]: fresh(swapped), [ID]: video }, "internal", "an analysis the video does not list");
  refuses({ [`${ID}/${name}`]: { body: "no JSON", observed: true, review: null }, [ID]: more([name], name) }, "internal", "a broken body");
  const blind = analysis(LINK, "안 봄", { basis: { frames: false, audio: false } }), dark = await fingerprint(blind);
  refuses({ [`${ID}/${dark}`]: fresh(blind), [ID]: more([dark], dark) }, "internal", "a new one that says it was observed");
  const hollow = { parts: [{}] }, hollowed = await fingerprint(hollow);
  refuses({ [`${ID}/${hollowed}`]: fresh(hollow), [ID]: more([hollowed], hollowed) }, "internal", "an analysis of another shape");
  const strange = { ...swapped, url: "https://www.youtube.com/watch?v=SYNTH-other" };
  refuses({ [`${ID}/${name}`]: fresh(strange), [ID]: more([name], name) }, "internal", "an analysis of another video");
  assert.deepEqual(send({ [`${ID}/${name}`]: fresh(swapped), [ID]: more([name], name) }), { ok: true });

  const empty = url => ({ url, added: "2026-01-01", latest: null, edit: {}, card: { about: {}, at: 1, order: [], made: { state: url ? "waiting" : "held", newer: null, title: null, category: null, tags: [], analysis: null, words: "" } } });
  refuses({ "yt-SYNTH-wrong": empty(LINK) }, "internal", "a video under another name");
  refuses({ [`web-${"0".repeat(16)}`]: empty("https://example.com/v") }, "internal", "a page under another name");
  refuses({ [`held-${"0".repeat(16)}`]: empty(LINK) }, "internal", "held with an address");
  const page = await identify("http://example.com/v?b=2&a=%20&utm_source=x");
  assert.deepEqual(send({ [page.id]: empty(page.url) }), { ok: true });
  refuses({ [page.id]: { ...empty(page.url), url: page.url.replace("http:", "https:") } }, "internal", "the same name, another address");
  const site = { ...swapped, url: "http://example.com/v?utm_source=y&b=2&a=+" }, listed = { ...docs()[page.id], latest: name };
  listed.card = { ...listed.card, order: [name], made: { ...listed.card.made, state: "pending" } };
  for (const url of ["http://example.org/v?b=2&a=+", "http://example.com/w?b=2&a=+", "http://example.com/v?b=2"]) refuses({ [`${page.id}/${name}`]: fresh({ ...site, url }), [page.id]: listed }, "internal", "an analysis of another page");
  assert.deepEqual(send({ [`${page.id}/${name}`]: fresh(site), [page.id]: listed }), { ok: true });
  const loose = analysis(null, "주소 없음"), { id: held } = await ask("import", "POST", loose), its = docs()[held], added = { ...swapped, url: null };
  refuses({ [`${held}/${name}`]: fresh(added), [held]: { ...its, latest: name, card: { ...its.card, order: [...its.card.order, name] } } }, "internal", "two analyses held as one video");
  assert.equal(page.id, `web-${(await sha("//example.com/v?a=+&b=2")).slice(0, 16)}`);

  // One wrong part stops everything that came with it.
  refuses({ "yt-SYNTH-fine1": empty("https://www.youtube.com/watch?v=SYNTH-fine1"), "yt-SYNTH-wrong": empty(LINK) }, "internal", "a good one beside a bad one");
  // Changed by hand in the sheet: neither approved nor replaced.
  const row = w.tabs[1].rows.find(r => r[0] === `${ID}/${name}`);
  row[2] = row[2].replace("바꿈", "고침");
  await refused(ask(`videos/${ID}/decision`, "POST", { decision: "approved" }), "sheet");
});

test("past the screen: an analysis goes only to the video its own address names", async () => {
  const w = ready(), { send } = reach(w), T = "SYNTH-other", long = "https://www.youtube.com/watch";
  const filed = async (id, url, address) => {
    const body = analysis(address, "가"), name = await fingerprint(body);
    const card = { about: {}, at: 1, order: [name], made: { state: "pending", newer: null, title: null, category: null, tags: [], analysis: null, words: "" } };
    return { [id]: { url, added: "2026-01-01", latest: name, edit: {}, card }, [`${id}/${name}`]: { body: JSON.stringify(body), observed: true, review: null } };
  };
  /** What the server says to a new video with an analysis of this address. What went in is taken out again. */
  const said = async (id, url, address) => {
    const before = w.text(), writes = await filed(id, url, address), got = send(writes);
    if (got.ok) assert.deepEqual(send(Object.fromEntries(Object.keys(writes).map(k => [k, null]))), { ok: true });
    else assert.equal(w.text(), before, `${address}: nothing is written`);
    return got.error ?? "ok";
  };
  const wrong = [];
  const expect = async (id, url, address, want) => {
    // The archive's own rule first, so that these lists cannot drift away from it.
    assert.equal((await identify(address).catch(() => ({}))).id === id ? "ok" : "internal", want, `identify: ${address}`);
    if (await said(id, url, address) !== want) wrong.push(`${address} should be ${want}`);
  };
  for (const address of [LINK, `${LINK}#x`, `${LINK}&t=5s#x`, `${long}/?a=1&v=SYNTH-demo1`, `${long}?v=${T}&v=SYNTH-demo1`, `${long}?%76=%53YNTH-demo1`, "https://youtube.com/?v=SYNTH-demo1",
    "https://youtu.be/SYNTH-demo1?si=abc", "https://www.youtube.com/shorts/SYNTH-demo1", "https://m.youtube.com/live/SYNTH-demo1?feature=share", "HTTP://WWW.YouTube.com:443/v/SYNTH-demo1",
    "https://www.youtube-nocookie.com/embed/SYNTH-demo1", ` https://music.youtube.com/watch?v=SYNTH-demo1 `]) await expect(ID, LINK, address, "ok");
  for (const address of [`${long}?v=${T}&x=SYNTH-demo1`, `${long}?v=${T}#v=SYNTH-demo1`, `${long}?v=SYNTH-demo1&v=${T}`, `${long}?v=SYNTH-demo1&v=`, `${long}?v=SYNTH-demo12`, `${long}?V=SYNTH-demo1`,
    `${long}?v=synth-demo1`, `${long}#v=SYNTH-demo1`, `${long}?list=SYNTH-demo1`, `https://youtu.be/${T}?v=SYNTH-demo1`, `https://youtu.be/${T}/SYNTH-demo1`, `https://www.youtube.com/shorts/${T}?v=SYNTH-demo1`,
    `https://www.youtube.com/embed/${T}#SYNTH-demo1`, "https://www.youtube.com/@SYNTH-demo1", "https://www.youtube.com/embed/%53YNTH-demo1", "https://studio.youtube.com/watch?v=SYNTH-demo1",
    "https://youtube.com.example.com/watch?v=SYNTH-demo1", "https://user@www.youtube.com/watch?v=SYNTH-demo1", `${LINK}&a= b`, `${LINK}&a=\\b`, "ftp://youtu.be/SYNTH-demo1", ""]) await expect(ID, LINK, address, "internal");
  // Any other page is told apart by its query, but not by order, tracking, scheme, a usual port or what follows "#".
  const page = await identify("https://example.com/v?id=1&b=%C7%D1+~*'");
  for (const address of [page.url, "http://EXAMPLE.com:443/v?b=%c7%d1%20%7E%2a'&id=1&utm_source=x&SI=y#z", "https://example.com:0080/v?&id=1&&b=%C7%D1+~*'"]) await expect(page.id, page.url, address, "ok");
  for (const address of ["https://example.com/v?id=2&b=%C7%D1+~*'", "https://example.com/v?id=1", "https://example.com/v", "https://example.com/v#?id=1&b=%C7%D1+~*'", "https://example.com:81/v?id=1&b=%C7%D1+~*'",
    "https://example.com/V?id=1&b=%C7%D1+~*'", "https://example.com/v?id=1&id=1&b=%C7%D1+~*'"]) await expect(page.id, page.url, address, "internal");
  // The server spells out what the browser's URL does. Odd pieces in every pair, and broken letters most of all.
  const odd = ["%", "%4", "%zz", "%Dz", "%E2%8z", "%00", "%80", "%C0%80", "%C3", "%A9", "%E0%80%80", "%E2%82", "%AC", "%ED%A0%80", "%EF%BB%BF", "%F0%9F%98", "%80", "%F4%90%80%80", "%F5", "가", "😀", "+", "=", "&", "a=", "!'()*~", "%26", "\ud800"];
  for (const a of odd) for (const b of odd) {
    const address = `https://example.com/가?q=${a}${b}&A=1&a`, { id, url } = await identify(address);
    if (await said(id, url, address) !== "ok") wrong.push(`${JSON.stringify(address)} should be ok`);
  }
  assert.deepEqual(wrong, []);

  // A good one beside a bad one, and a new analysis of a video that is there.
  const bad = await filed(ID, LINK, `${long}?v=${T}&x=SYNTH-demo1`), before = w.text();
  assert.equal(send({ ...await filed(`yt-${T}`, `${long}?v=${T}`, `https://youtu.be/${T}`), ...bad }).error, "internal");
  assert.equal(w.text(), before);
  assert.deepEqual(send(await filed(ID, LINK, LINK)), { ok: true });
});

test("everything the screen may do still passes the server", async () => {
  const w = ready(), ask = screen(w);
  const odd = "https://m.youtube.com/watch?v=%53YNTH-demo1&feature=x", body = analysis(odd, "가 \u2028 \"😀\" 1");
  await ask("import", "POST", body);
  await ask(`videos/${ID}/decision`, "POST", { decision: "approved" });
  await ask("import", "POST", analysis(LINK, "나"));
  await ask(`videos/${ID}/decision`, "POST", { decision: "rejected" });
  await ask(`videos/${ID}/decision`, "POST", { decision: "approved" });
  await ask("import", "POST", analysis("http://example.com:8080/영상?b=1&a=~*&utm_source=x", "웹"));
  // A held analysis moves to a video that already has others.
  const held = await ask("import", "POST", analysis(null, "주소 없음"));
  await ask(`videos/${held.id}/decision`, "POST", { decision: "rejected" });
  const moved = await ask(`videos/${held.id}/url`, "POST", { url: LINK }), seen = await ask(`videos/${moved.id}`);
  assert.deepEqual([seen.versions, seen.state, seen.newer], [3, "approved", "pending"]);
  await ask("import", "POST", analysis(null, "아직 없음"));
  // A backup with several reviewed analyses of one video arrives in a single request.
  const out = await ask("export"), again = ready(), there = screen(again);
  assert.deepEqual(await there("import", "POST", out), { kind: "video-archive/1", created: 3, total: 3, unapproved: 0 });
  assert.equal(again.calls.filter(c => c === "bchWrite").length, 1);
  // Coming back, every analysis carries its video's address, and videos of the same moment have no order.
  const plain = videos => [...videos].sort((x, y) => String(x.url) < String(y.url) ? -1 : 1).map(v => ({ ...v, analyses: v.analyses.map(x => ({ ...x, analysis: { ...x.analysis, url: v.url } })) }));
  assert.deepEqual(plain((await there("export")).videos), plain(out.videos));
  assert.equal((await there(`videos/${ID}`)).newer, "pending");
  for (const v of (await there("videos")).videos) await there(`videos/${v.id}`, "DELETE");
  assert.deepEqual([again.keys(0), again.keys(1)], [[], []]);
});
