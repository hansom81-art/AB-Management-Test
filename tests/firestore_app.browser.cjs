// The video archive's screen on Google's Auth and Firestore emulators, in a real browser (#320). Made-up records only.
// Run by tests/test_firestore_app.py with FIREBASE_TOOLS=<node_modules>. Set SHOTS=<directory> to also save screenshots.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { execFileSync, spawn } = require("node:child_process");
const { chromium } = require("playwright");

const APP = "prototypes/video-knowledge-archive", TOOLS = process.env.FIREBASE_TOOLS, shots = process.env.SHOTS;
const SECRET = "합성비밀문장가나다", MEMO = "합성메모라마바", LINK = "https://www.youtube.com/watch?v=SYNTH-demo1";
const folder = fs.mkdtempSync(path.join(os.tmpdir(), "firestore-app-"));
const at = name => path.join(folder, name);
const step = name => console.log(`${name} (${((Date.now() - began) / 1000).toFixed(1)}s)`);
const began = Date.now();

/** Everything that tries to leave this computer has to ask here and is refused. */
async function gate() {
  const asked = [];
  const server = http.createServer((request, reply) => { asked.push(new URL(request.url).hostname); reply.writeHead(403).end(); });
  server.on("connect", (request, socket) => { asked.push(request.url.split(":")[0]); socket.on("error", () => {}); socket.end("HTTP/1.1 403 Forbidden\r\n\r\n"); });
  await new Promise(done => server.listen(0, "127.0.0.1", done));
  return { asked, address: `127.0.0.1:${server.address().port}` };
}

let program;
async function serve(proxy) {
  program = spawn("python3", [`${APP}/firebase/local.py`, "--tools", TOOLS, "--port", "0", "--proxy", proxy, "--data", at("data")], { stdio: ["ignore", "pipe", "inherit"] });
  return new Promise((done, fail) => {
    program.stdout.once("data", d => done(JSON.parse(String(d))));
    program.once("exit", () => fail(new Error("the emulators did not start")));
  });
}
const stop = () => new Promise(done => { program.removeAllListeners("exit"); program.once("exit", done); program.kill("SIGTERM"); });

const files = dir => fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter(f => f.isFile()).map(f => path.join(f.parentPath, f.name));
/** The files that hold the words. */
const holding = (words, list) => {
  const forms = [Buffer.from(words), Buffer.from(words, "utf16le")];
  return list.filter(f => { const body = fs.readFileSync(f); return forms.some(x => body.includes(x)); });
};

async function main() {
  const [inside, outside] = [await gate(), await gate()];
  let on = await serve(outside.address);
  step("emulators ready");
  const docs = () => `http://${on.firestore}/v1/projects/demo-archive/databases/(default)/documents`;
  const rest = async (where, token, method = "GET", body) => {
    const got = await fetch(`${docs()}${where}`, { method, headers: token ? { Authorization: `Bearer ${token}` } : {}, body: body && JSON.stringify(body) });
    return { status: got.status, body: await got.text() };
  };
  const token = async name => (await (await fetch(`http://${on.auth}/identitytoolkit.googleapis.com/v1/accounts:signInWithIdp?key=x`, { method: "POST",
    headers: { "Content-Type": "application/json" }, body: JSON.stringify({ requestUri: "http://localhost", returnSecureToken: true,
      postBody: `providerId=google.com&id_token=${encodeURIComponent(JSON.stringify({ sub: name, email: `${name}@example.com`, email_verified: true }))}` }) })).json()).idToken;

  const said = [], problems = [];
  const start = async profile => {
    const context = await chromium.launchPersistentContext(at(profile), { viewport: { width: 344, height: 882 }, locale: "ko-KR", deviceScaleFactor: shots ? 2 : 1,
      proxy: { server: `http://${inside.address}`, bypass: "localhost,127.0.0.1" } });
    context.setDefaultTimeout(10000);
    context.on("console", m => said.push(m.text()));
    // A browser may keep the answer to a GET on disk, and sometimes did (#320).
    context.on("request", r => { if (![new URL(on.url).port, ""].includes(new URL(r.url()).port) && !["POST", "OPTIONS"].includes(r.method())) problems.push(`${r.method()} ${r.url()}`); });
    context.on("weberror", e => problems.push(String(e.error())));
    return context;
  };
  const open = async (context, hash = "") => { const page = await context.newPage(); await page.goto(on.url + hash); return page; };
  const login = async (page, name = "owner") => { await page.fill("#login input", name); await page.click("#login button"); };
  const enter = async (context, hash = "") => { const page = await open(context, hash); await login(page); await page.waitForSelector("#logout"); return page; };
  const put = async (page, body) => {
    await page.goto(`${on.url}#`); // From another page, so that the form is a new one.
    await page.waitForSelector("text=모아 둔 영상을 찾아보세요");
    await page.goto(`${on.url}#add`);
    await page.click("text=분석 결과·검수 결과·백업 파일 넣기");
    await page.fill(".importer textarea", typeof body === "string" ? body : JSON.stringify(body));
    await page.click(".importer button:text-is('넣기')");
  };
  const search = async (page, words, count) => {
    await page.goto(`${on.url}#library`);
    await page.fill("input[type=search]", words);
    await page.waitForSelector(`#count:has-text('개 중 ${count}개')`);
  };
  const content = (title, basis) => ({ title, summary: `${SECRET} 요약`, category: "기타", tags: ["합성"], topics: [], people: [], unverified: [],
    moments: [{ at: "0:01", text: "첫 장면" }], claims: [{ text: "합성 주장", by: "", at: null, health: false }], basis });
  const analysis = (url, title, basis = { frames: true, audio: true }) => ({ schema: "video-analysis/1", synthetic: true, url, provider: "mock", model: "none",
    prompt: "test/1", analyzed_at: "2026-12-29T00:00:00Z", duration: 60, parts: [{ start: 0, end: 60, content: content(title, basis) }] });

  // Settings that are missing, or that name anything but an emulator here: nothing is contacted.
  let context = await start("profile");
  for (const config of [null, { projectId: "real-project", auth: on.auth, firestore: on.firestore }, { projectId: "demo-archive", auth: on.auth, firestore: "firestore.googleapis.com:443" }]) {
    const page = await context.newPage(), to = new Set();
    page.on("request", r => to.add(new URL(r.url()).origin));
    await page.route("**/config.json", route => config ? route.fulfill({ json: config }) : route.fulfill({ status: 404, body: "" }));
    await page.goto(on.url);
    await page.waitForSelector("#closed");
    assert.equal(await page.locator("#login").count(), 0);
    assert.deepEqual([...to], [new URL(on.url).origin]);
    await page.close();
  }
  step("fails closed");

  // The owner registers a video, twice and from two screens at once, and it is one record.
  let page = await enter(context, "#add");
  await page.fill("input[type=url]", "https://youtu.be/SYNTH-demo1?si=abc");
  await page.click("button:text-is('등록하기')");
  await page.waitForSelector("h2:has-text('SYNTH-demo1')");
  assert.equal(await page.locator("iframe, #view img, button:has-text('재생')").count(), 0);
  const second = await enter(context, "#add");
  await second.fill("input[type=url]", LINK);
  await second.click("button:text-is('등록하기')");
  await second.waitForSelector("#notice:has-text('이미 있는 영상입니다')");
  const NEW = "https://www.youtube.com/watch?v=SYNTH-both1";
  const both = [page, second];
  for (const p of both) { await p.goto(`${on.url}#add`); await p.fill("input[type=url]", NEW); }
  await Promise.all(both.map(p => p.click("button:text-is('등록하기')")));
  for (const p of both) await p.waitForSelector("h2:has-text('SYNTH-both1')");
  const notices = await Promise.all(both.map(p => p.textContent("#notice")));
  assert.deepEqual(notices.map(n => n.includes("이미 있는")).sort(), [false, true]);

  // An analysis is filed once, found by its words, and approved only if picture or sound was looked at.
  await put(page, analysis(LINK, "[가상] 본 영상"));
  await page.waitForSelector("#notice:has-text('분석 결과를 넣었습니다')");
  await page.waitForSelector("h2:has-text('[가상] 본 영상')");
  await put(page, { ...analysis(LINK, "[가상] 본 영상"), analyzed_at: "later" });
  await page.waitForSelector("#notice:has-text('이미 있는 분석')");
  await page.click("text=내가 확인하고 등록");
  await page.waitForSelector(".badge:has-text('합성 자료 승인')");
  await page.click("text=제목·분류·태그·채널·메모 고치기");
  await page.fill("details textarea >> nth=-1", MEMO);
  await page.click("text=저장 >> nth=-1");
  await page.waitForSelector(`text=내 메모: ${MEMO}`);

  await put(page, analysis(NEW, "[가상] 안 본 영상", { frames: false, audio: false }));
  await page.waitForSelector("text=화면과 음성을 모두 분석하지 않은 구간이 있어 승인할 수 없습니다");
  assert.equal(await page.locator("text=내가 확인하고 등록").count(), 0);
  const mine = await token("owner"), unseen = "/videos/yt-SYNTH-both1";
  const hash = JSON.parse((await rest(unseen, mine)).body).fields.latest.stringValue;
  const answer = { schema: "video-review/1", video: "yt-SYNTH-both1", analysis: hash, reviewer: "GPT", reviewed_at: "x", decision: "approved", notes: "", claims: [] };
  await put(page, answer);
  await page.waitForSelector("#notice:has-text('승인할 수 없습니다')");
  // The same approval sent past the screen, with the owner's own login: the rules refuse it.
  const approve = key => rest(`${key}?updateMask.fieldPaths=review`, mine, "PATCH", { fields: { review: { mapValue: { fields: {
    video: { stringValue: "yt-SYNTH-both1" }, analysis: { stringValue: hash }, decision: { stringValue: "approved" } } } } } });
  assert.equal((await approve(`${unseen}/analyses/${hash}`)).status, 403);
  // One without an address, until it gets one.
  await put(page, analysis(null, "[가상] 주소 없음"));
  await page.waitForSelector("text=원본 영상 주소가 없어 검수 대기로 보관합니다");
  await page.fill("#view input[type=url]", "https://www.youtube.com/watch?v=SYNTH-held1");
  await page.click("text=주소 넣기");
  await page.waitForFunction(() => location.hash === "#yt-SYNTH-held1");
  await page.waitForSelector("text=내가 확인하고 등록");
  await search(page, SECRET, 3);
  await search(page, `${SECRET} ${MEMO}`, 1);
  if (shots) await page.screenshot({ path: `${shots}/firestore-library.png` });
  step("registered, filed, reviewed");

  // More than one request's worth of videos, from a backup.
  const kept = Array.from({ length: 55 }, (_, n) => ({ url: `https://www.youtube.com/watch?v=SYNTHmany${String(n).padStart(2, "0")}`, duration: null,
    added: `2026-01-01T00:00:${String(n).padStart(2, "0")}+00:00`, edit: { title: `[가상] 여러 개 ${n}번` }, analyses: [] }));
  await put(page, { schema: "video-archive/1", exported_at: "x", videos: kept });
  await page.waitForSelector("#notice:has-text('영상 55개 중 새로운 55개')", { timeout: 30000 });
  await search(page, "여러 개 0번", 1);
  await page.waitForSelector("#count:has-text('58개 중 1개')");
  step("paged");

  // The program that keeps records on this computer reads what this screen exports, and shows the same.
  await page.goto(`${on.url}#add`);
  const [download] = await Promise.all([page.waitForEvent("download"), page.click("text=전체 내보내기 (JSON)")]);
  await download.saveAs(at("export.json"));
  const read = JSON.parse(execFileSync("python3", ["-c", `
import json, sys
sys.path.insert(0, sys.argv[1])
import archive
s = archive.Archive(sys.argv[2])
done = s.load(json.load(open(sys.argv[3], encoding="utf-8")))
print(json.dumps([done, s.find(sys.argv[4])["videos"]]))`, APP, at("local.db"), at("export.json"), SECRET], { encoding: "utf8" }));
  assert.deepEqual([read[0].created, read[0].unapproved], [58, 0]);
  assert.deepEqual(read[1].map(v => [v.id, v.state]).sort(), [["yt-SYNTH-both1", "pending"], ["yt-SYNTH-demo1", "approved"], ["yt-SYNTH-held1", "pending"]]);
  fs.rmSync(at("export.json"));

  // Nobody else gets in, by the screen or past it, and the screen says nothing about what is there.
  const others = await start("other-profile"), stranger = await open(others, "#yt-SYNTH-demo1");
  assert.doesNotMatch(await stranger.textContent("body"), /가상|합성비밀|합성메모/);
  await login(stranger, "someone-else");
  await stranger.waitForSelector("text=이 계정은 이 보관함을 열 수 없습니다");
  assert.equal(await stranger.locator("#logout, .item").count(), 0);
  assert.doesNotMatch(await stranger.textContent("body"), /가상|합성비밀|합성메모/);
  if (shots) await stranger.screenshot({ path: `${shots}/firestore-refused.png` });
  await others.close();
  for (const who of [null, await token("someone-else")]) {
    assert.deepEqual([(await rest("/videos/yt-SYNTH-demo1", who)).status, (await rest("/videos?pageSize=10", who)).status,
      (await rest("/videos/yt-SYNTH-demo1", who, "DELETE")).status, (await rest("/videos?documentId=yt-SYNTH-demo9", who, "POST", { fields: {} })).status], [403, 403, 403, 403]);
  }
  step("others refused");

  // Logging out empties this tab and every other one; going back shows nothing.
  await second.goto(`${on.url}#yt-SYNTH-demo1`);
  await second.waitForSelector(`text=${SECRET}`);
  await page.goto(`${on.url}#yt-SYNTH-demo1`);
  await page.waitForSelector(`text=${SECRET}`);
  // Nothing is in the browser's stores, neither while logged in nor afterwards.
  const empty = async () => {
    assert.deepEqual(await page.evaluate(async () => [localStorage.length, sessionStorage.length, document.cookie, (await caches.keys()).length,
      (await navigator.serviceWorker.getRegistrations()).length]), [0, 0, "", 0, 0]);
    const stores = await page.evaluate(async () => (await indexedDB.databases()).map(d => d.name));
    assert.deepEqual(stores.filter(n => !/heartbeat/.test(n)), [], "only the SDK's own note of the days it was used");
  };
  await empty();
  await page.click("#logout");
  for (const p of [page, second]) {
    await p.waitForSelector("#login");
    assert.doesNotMatch(await p.textContent("body"), /합성비밀|합성메모/);
  }
  await page.goBack().catch(() => {});
  await page.waitForSelector("#login");
  assert.doesNotMatch(await page.textContent("body"), /합성비밀|합성메모/);
  await empty();
  await context.close();
  step("logged out");

  // The browser and every program are started again: the same records are there after a login.
  const logs = () => files(path.dirname(on.log)).filter(f => f.endsWith(".log"));
  assert.ok(logs().length);
  assert.deepEqual([holding(SECRET, logs()), holding(MEMO, logs())], [[], []]);
  await stop();
  on = await serve(outside.address);
  context = await start("profile");
  page = await open(context, "#library");
  assert.ok(await page.waitForSelector("#login"), "a new page asks for the login again");
  await login(page);
  await search(page, `${SECRET} ${MEMO}`, 1);
  await page.click("#items .item");
  await page.waitForSelector(".badge:has-text('합성 자료 승인')");
  for (const width of [280, 344, 690, 1280]) {
    await page.setViewportSize({ width, height: 882 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${width}px`);
  }
  step("restarted");

  // Deleting takes the analyses along.
  const admin = async () => JSON.parse((await rest(":runQuery", "owner", "POST", { structuredQuery: { from: [{ collectionId: "analyses", allDescendants: true }] } })).body)
    .filter(x => x.document).map(x => x.document.name.split("/").at(-3)).sort();
  assert.deepEqual(await admin(), ["yt-SYNTH-both1", "yt-SYNTH-demo1", "yt-SYNTH-held1"]);
  page.on("dialog", d => d.accept());
  await page.click("button:text-is('삭제')");
  await page.waitForSelector("#count:has-text('57개 중')");
  assert.deepEqual(await admin(), ["yt-SYNTH-both1", "yt-SYNTH-held1"]);
  await search(page, MEMO, 0);

  // The page itself can reach nothing but the two emulators.
  await page.evaluate(async () => {
    const to = "https://outside.example/?x=1";
    navigator.sendBeacon(to, "x");
    await Promise.all([fetch(to, { mode: "no-cors" }).then(() => { throw new Error("sent"); }, () => {}),
      new Promise(done => { const i = new Image(); i.onerror = done; i.src = to; })]);
  });
  // Without the database there is a plain message, not old records.
  await stop();
  await page.evaluate(() => { location.hash = "yt-SYNTH-held1"; });
  await page.waitForSelector("text=프로그램에 연결하지 못했습니다", { timeout: 30000 });
  assert.doesNotMatch(await page.textContent("#view"), /합성비밀/);
  await context.close();
  step("deleted, offline");

  assert.deepEqual(inside.asked, [], "the browser asks nothing outside");
  assert.deepEqual([holding(SECRET, files(at("profile"))), holding(MEMO, files(at("profile")))], [[], []]);
  assert.ok(holding("localhost", files(at("profile"))).length, "the search itself works");
  assert.deepEqual(said.filter(t => /합성비밀|합성메모|가상/.test(t)), []);
  assert.deepEqual(problems, []);
  console.log(`refused on the way out of the tools: ${[...new Set(outside.asked)].join(", ") || "nothing"}`);
}

main().then(() => console.log("browser checks passed"), error => { console.error(error); process.exitCode = 1; })
  .finally(async () => { if (program && program.exitCode === null) await stop(); fs.rmSync(folder, { recursive: true, force: true, maxRetries: 5 }); process.exit(); });
