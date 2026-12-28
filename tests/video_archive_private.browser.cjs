// A private video file, from local analysis to a kept record, in a real browser (#297). Made-up material only.
// Run by tests/test_video_archive.py where Playwright and ffmpeg are installed. Set SHOTS=<directory> to also save screenshots.
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { execFileSync, spawn } = require("node:child_process");
const { chromium } = require("playwright");

const APP = "prototypes/video-knowledge-archive", WATCH = ".claude/skills/watch/scripts";
const SECRET = "합성비밀문장가나다", MEMO = "합성메모라마바";
const shots = process.env.SHOTS;
const folder = fs.mkdtempSync(path.join(os.tmpdir(), "video-private-"));
const at = name => path.join(folder, name);
let server;

// Everything that tries to leave this computer, from the program or the browser, has to ask here and is refused.
const asked = [];
const gate = http.createServer((request, reply) => { asked.push(new URL(request.url).hostname); reply.writeHead(403).end(); });
gate.on("connect", (request, socket) => { asked.push(request.url.split(":")[0]); socket.on("error", () => {}); socket.end("HTTP/1.1 403 Forbidden\r\n\r\n"); });
const hosts = () => [...new Set(asked.splice(0))].sort();

const outside = () => {
  const proxy = `http://127.0.0.1:${gate.address().port}`;
  return { PATH: process.env.PATH, HOME: folder, PYTHONDONTWRITEBYTECODE: "1", GEMINI_API_KEY: "fake", GROQ_API_KEY: "fake", OPENAI_API_KEY: "fake",
    HTTP_PROXY: proxy, HTTPS_PROXY: proxy, http_proxy: proxy, https_proxy: proxy };
};

async function serve(provider, store = "archive.db") {
  if (server) { server.kill(); await new Promise(done => server.once("exit", done)); }
  server = spawn("python3", [`${APP}/serve.py`, "--port", "0", "--store", at(store), "--provider", provider], { env: outside() });
  return new Promise((done, fail) => {
    server.stdout.once("data", d => done(String(d).trim()));
    server.once("exit", () => fail(new Error("server did not start")));
  });
}

/** The documented local steps on a made-up file. Writing the summary is Claude's part; here it is the subtitle itself. */
function analysed() {
  fs.writeFileSync(at("v.srt"), `1\n00:00:00,500 --> 00:00:02,000\n${SECRET}\n\n2\n00:00:05,000 --> 00:00:06,000\n둘째 장면\n`);
  const run = (tool, ...args) => execFileSync(tool, args, { encoding: "utf8", env: outside() });
  run("ffmpeg", "-v", "error", "-f", "lavfi", "-i", "color=red:s=320x180:d=4", "-f", "lavfi", "-i", "color=blue:s=320x180:d=4", "-i", at("v.srt"),
    "-filter_complex", "[0][1]concat=n=2:v=1[v]", "-map", "[v]", "-map", "2:s", at("v.mkv"));
  const report = run("python3", `${WATCH}/watch.py`, at("v.mkv"), "--engine", "local", "--no-whisper", "--out-dir", folder);
  const frames = [...report.matchAll(/\(t=(\d\d:\d\d)/g)].map(m => m[1]);
  run("ffmpeg", "-v", "error", "-i", at("v.mkv"), "-map", "0:s:0", at("v.vtt"));
  const said = [...run("python3", `${WATCH}/transcribe.py`, at("v.vtt")).matchAll(/^\[(\d\d:\d\d)\] (.+)$/gm)];
  assert.deepEqual([frames, said.map(s => s[2])], [["00:00", "00:04"], [SECRET, "둘째 장면"]]);
  return { schema: "video-analysis/1", synthetic: false, url: null, provider: "local", model: "claude", prompt: "watch-local/1",
    analyzed_at: "2026-12-28T00:00:00Z", duration: 8, parts: [{ start: 0, end: 8, content: { title: "[가상] 비공개 파일", summary: said[0][2],
      category: "기타", tags: ["합성"], topics: [], moments: said.map(s => ({ at: s[1], text: s[2] })), people: [], claims: [],
      unverified: ["음성은 자막으로만 확인"], basis: { frames: true, audio: false } } }] };
}

/** Whether the words are in any file the browser wrote. */
function left(words) {
  const forms = [Buffer.from(words), Buffer.from(words, "utf16le")];
  return fs.readdirSync(at("profile"), { recursive: true, withFileTypes: true }).filter(f => f.isFile())
    .map(f => path.join(f.parentPath, f.name)).filter(f => { const body = fs.readFileSync(f); return forms.some(x => body.includes(x)); });
}

async function main() {
  await new Promise(done => gate.listen(0, "127.0.0.1", done));
  const made = analysed();
  assert.deepEqual(hosts(), [], "the local analysis asks nothing outside");
  fs.writeFileSync(at("analysis.json"), JSON.stringify(made));

  let url = await serve("mock");
  const context = await chromium.launchPersistentContext(at("profile"), { viewport: { width: 344, height: 882 }, locale: "ko-KR",
    deviceScaleFactor: shots ? 2 : 1, proxy: { server: `http://127.0.0.1:${gate.address().port}`, bypass: "localhost" } }); // Playwright would send localhost there too
  const page = context.pages()[0];
  page.setDefaultTimeout(8000);
  const problems = [];
  page.on("pageerror", e => problems.push(e.message));

  // The file goes in, is found by its own words, and cannot be approved without an original address.
  await page.goto(`${url}#add`);
  await page.click("text=분석 결과·검수 결과·백업 파일 넣기");
  await page.setInputFiles(".importer input[type=file]", at("analysis.json"));
  await page.waitForSelector("h2:has-text('[가상] 비공개 파일')");
  const own = page.url().split("#")[1];
  assert.match(own, /^held-/);
  assert.match(await page.textContent("#view"), /음성을 분석하지 않은 결과.*원본 영상 주소가 없어|원본 영상 주소가 없어.*음성을 분석하지 않은 결과/s);
  assert.equal(await page.locator("text=내가 확인하고 등록").count(), 0);
  await page.click("text=제목·분류·태그·채널·메모 고치기");
  await page.fill("details textarea >> nth=-1", MEMO);
  await page.click("text=저장 >> nth=-1");
  await page.waitForSelector(`text=내 메모: ${MEMO}`);
  const { answer } = await (await page.request.get(`${url}api/videos/${own}/packet`)).json();
  const form = body => page.evaluate(async text => (await (await fetch("api/import", { method: "POST", headers: { "X-Archive": "1" }, body: text })).json()), JSON.stringify(body));
  assert.equal((await form({ ...answer, decision: "approved" })).error, "no_url");
  assert.equal((await form({ ...answer, decision: "rejected", notes: "합성 검수", plain: "쉬운 합성 설명" })).kind, "video-review/1");

  // After a restart it is still there, at each size, and the app shows the approved logo's own file.
  url = await serve("mock");
  for (const [name, width, height] of [["phone", 344, 882], ["unfolded", 690, 829], ["pc", 1280, 900]]) {
    await page.setViewportSize({ width, height });
    await page.goto(`${url}#library`);
    await page.fill("input[type=search]", SECRET);
    await page.waitForSelector("#count:has-text('1개 중 1개')");
    await page.click("#items .item");
    await page.waitForSelector("text=쉬운 합성 설명");
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name);
    assert.equal(await page.$eval(".brand img", i => i.complete && i.naturalWidth), 192);
    if (shots) await page.screenshot({ path: `${shots}/private-${name}.png`, fullPage: true });
  }
  const { icons } = await (await page.request.get(`${url}manifest.webmanifest`)).json();
  const sha = body => crypto.createHash("sha256").update(body).digest("hex");
  for (const { src } of icons)
    assert.equal(sha(await (await page.request.get(url + src)).body()), sha(fs.readFileSync(`docs/archive/${src}`)), src);

  // Scripts in the page cannot send anything out, and no answer with records may be kept.
  await page.evaluate(async () => {
    const to = "https://outside.example/?x=1";
    navigator.sendBeacon(to, "x");
    try { new WebSocket("wss://outside.example"); } catch { /* refused */ }
    await Promise.all([fetch(to, { mode: "no-cors" }).then(() => { throw new Error("sent"); }, () => {}),
      new Promise(done => { const i = new Image(); i.onerror = done; i.src = to; })]);
  });
  for (const api of ["videos", `videos/${own}`, "export"])
    assert.equal((await page.request.get(`${url}api/${api}`)).headers()["cache-control"], "no-store", api);
  assert.deepEqual(hosts(), [], "mock mode asks nothing outside");

  // With a key set, a link that is not one of the public tests still does not reach Google's API. YouTube is asked for the picture.
  const link = "https://www.youtube.com/watch?v=SYNTHpriv01";
  url = await serve("gemini");
  await page.goto(`${url}#add`);
  await page.fill("input[type=url]", link);
  await page.click("text=분석하기");
  await page.waitForSelector("text=이 영상의 주소는 보내지 않고 보관만 했습니다");
  await page.waitForFunction(() => !document.querySelector(".picture img"));
  assert.deepEqual(hosts(), ["i.ytimg.com"]);
  // As the program starts by itself, YouTube is also asked for the title. The refusals above prove that the gate sees it.
  url = await serve("keep", "keep.db");
  await page.goto(`${url}#add`);
  await page.fill("input[type=url]", link);
  await page.click("text=보관하기");
  await page.waitForSelector("text=제목을 가져오지 못했습니다");
  await page.waitForFunction(() => !document.querySelector(".picture img"));
  assert.deepEqual(hosts(), ["i.ytimg.com", "www.youtube.com"]);

  // Nothing of the record is in any file of the browser, though its copy of the empty screen is.
  await page.evaluate(() => navigator.serviceWorker.ready);
  await context.close();
  assert.ok(left("출연자의 주장").length, "the search itself works");
  assert.deepEqual([left(SECRET), left(MEMO)], [[], []]);
  assert.deepEqual(problems, []);
}

main().then(() => console.log("browser checks passed"), error => { console.error(error); process.exitCode = 1; })
  .finally(() => { server?.kill(); fs.rmSync(folder, { recursive: true, force: true, maxRetries: 5 }); process.exit(); });
