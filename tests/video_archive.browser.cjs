// Real-browser checks, run by tests/test_video_archive.py where Playwright is installed.
// Set SHOTS=<directory> to also save screenshots.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { chromium } = require("playwright");

const shots = process.env.SHOTS;
const PICTURE = "docs/archive/" + JSON.parse(fs.readFileSync("docs/archive/manifest.webmanifest")).icons[1].src;
const folder = fs.mkdtempSync(path.join(os.tmpdir(), "video-archive-"));
let server;

async function serve(...more) {
  server = spawn("python3", ["prototypes/video-knowledge-archive/serve.py", "--port", "0", "--store", path.join(folder, "archive.db"), ...(more.length ? more : ["--provider", "mock"])]);
  return new Promise((done, fail) => {
    server.stdout.once("data", d => done(String(d).trim()));
    server.once("exit", () => fail(new Error("server did not start")));
  });
}

async function fits(page, name) {
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  assert.ok(wide <= 0, `${name}: ${wide}px too wide`);
  const small = await page.$$eval("button, input, select, textarea, summary, .jump, nav a", all => all
    .filter(b => b.offsetParent && b.getBoundingClientRect().height < 43.5).map(b => b.textContent || b.outerHTML));
  assert.deepEqual(small, [], name);
  if (shots) await page.screenshot({ path: `${shots}/${name}.png`, fullPage: true });
}

async function main() {
  const browser = await chromium.launch();
  let url = await serve();
  const context = await browser.newContext({ viewport: { width: 344, height: 882 }, locale: "ko-KR", deviceScaleFactor: shots ? 2 : 1,
    permissions: ["clipboard-read", "clipboard-write"] });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const problems = [];
  page.on("pageerror", e => problems.push(e.message));
  page.on("dialog", d => d.accept());

  const tab = name => page.click(`#tabs >> text="${name}"`);

  // The first screen leads to registering. One link: analysed, waiting for review.
  await page.goto(url);
  await page.click("text=첫 영상 등록하기");
  await page.fill("input[type=url]", "https://youtu.be/SYNTH-demo2?si=copied");
  await page.click("text=분석하기");
  await page.waitForSelector("h2:has-text('저녁 산책')");
  assert.match(await page.textContent("#view"), /검수 대기.*의료 조언이 아닙니다.*독립 검증 안 됨/s);

  // The packet goes to the reviewer by copy, and the answer comes back by paste.
  await page.click("text=GPT 검수 자료 복사");
  await page.waitForSelector("#notice:has-text('복사했습니다')");
  const packet = JSON.parse(await page.evaluate(() => navigator.clipboard.readText()));
  packet.answer.decision = "approved";
  packet.answer.notes = "합성 검수";
  packet.answer.claims[0] = { id: "0-0", check: "disputed", source: "https://example.org/study" };
  const answer = async text => {
    if (!await page.locator(".importer[open]").count()) await page.click("text=GPT 검수 결과 넣기");
    await page.fill(".importer textarea", text);
    await page.click(".importer >> text=넣기 >> nth=-1");
  };
  await answer("{");
  await page.waitForSelector("#notice:has-text('JSON 형식이 아닙니다')");
  await answer("```json\n" + JSON.stringify(packet.answer) + "\n```");
  await page.waitForSelector(".badge:has-text('합성 자료 승인 (실제 검증 아님)')");
  assert.match(await page.textContent("#view"), /반대 근거 있음.*GPT/s);

  // Jumps lead to the right second; a doubtful time is not a link.
  assert.equal(await page.getAttribute(".moments a >> nth=0", "href"), "https://www.youtube.com/watch?v=SYNTH-demo2&t=130s");
  assert.match(await page.textContent(".moments li >> nth=-1"), /21:00시각 확인 필요/);

  // The same video again opens the same record.
  await tab("등록");
  await page.click("text=예시 2");
  await page.waitForSelector("#notice:has-text('이미 있는 영상')");
  for (const n of [1, 3]) {
    await tab("등록");
    await page.click(`text=예시 ${n}`);
    await page.waitForSelector(".moments");
  }
  assert.match(await page.textContent("#view"), /분석하지 못한 구간: 30:00~01:15:00/);
  assert.ok(await page.isVisible("text=빠진 구간만 분석"));

  // Edit, then find it by the new words, category and state.
  await page.click("text=제목·분류·태그·채널·메모 고치기");
  await page.fill("details textarea >> nth=-1", "지도 전시와 같이 볼 것");
  await page.fill("label:has-text('채널') input", "합성 채널");
  await page.click("text=저장 >> nth=-1");
  await page.waitForSelector("text=내 메모: 지도 전시와");
  await page.click("text=← 목록");
  await page.waitForSelector("#count:has-text('3개 중 3개')");
  await page.fill("input[type=search]", "지도 전시");
  await page.waitForSelector("#count:has-text('3개 중 1개')");
  await page.fill("input[type=search]", "");
  await page.selectOption("select >> nth=2", "approved");
  await page.waitForSelector("#count:has-text('3개 중 1개')");
  await page.selectOption("select >> nth=2", "");
  await page.waitForSelector("#count:has-text('3개 중 3개')");

  // Interest is the owner's mark; the topics on the first screen follow it, also when it is taken away.
  await page.fill("input[type=search]", "합성 채널");
  await page.waitForSelector("#count:has-text('3개 중 1개')");
  await page.click(".item");
  await page.selectOption(".liking select", "3");
  await page.waitForSelector("#notice:has-text('관심도')");
  await tab("홈");
  await page.click("button:has-text('#지도')");
  await page.waitForSelector("#count:has-text('3개 중 1개')");
  await page.click(".item");
  await page.selectOption(".liking select", "0");
  await page.waitForSelector("#notice:has-text('관심도')");
  await tab("홈");
  await page.waitForSelector("text=최근 추가");
  assert.equal(await page.locator("text=내 관심 주제").count(), 0);
  await page.fill("input[type=search]", "산책");
  await page.click(".find button");
  await page.waitForSelector("#count:has-text('3개 중 1개')");
  await page.fill("input[type=search]", "");
  await page.waitForSelector("#count:has-text('3개 중 3개')");

  // A search still on its way must not stop another page from opening.
  await page.route("**/api/videos/yt-*", async r => { await new Promise(done => setTimeout(done, 500)); await r.continue().catch(() => {}); }); // unroute below may have let it go already
  await page.fill("input[type=search]", "산책");
  await page.waitForSelector("#count:has-text('3개 중 1개')");
  await page.fill("input[type=search]", "");
  await page.click(".item");
  await page.waitForSelector("h2");
  await page.unroute("**/api/videos/yt-*");
  await page.click("text=← 목록");
  await page.waitForSelector("#count:has-text('3개 중 3개')");

  // Markup inside an analysis is shown as text.
  const made = { ...packet.analysis, url: null };
  made.parts = structuredClone(made.parts);
  made.parts[0].content.title = "<img src=x onerror=alert(1)>";
  await tab("등록");
  await page.click("text=분석 결과·검수 결과·백업 파일 넣기");
  await page.fill(".importer textarea", JSON.stringify(made));
  await page.click(".importer >> text=넣기 >> nth=-1");
  await page.waitForSelector("h2:has-text('<img')");
  assert.match(await page.textContent("#view"), /원본 영상 주소가 없어/);
  assert.equal(await page.locator("main img").count(), 0);
  await page.click("text=삭제");
  await page.waitForSelector("#count:has-text('3개 중 3개')");

  // Neither picture nor sound was analysed: no way to approve, on screen or by a pasted review.
  const blind = structuredClone(packet.analysis);
  blind.url = "https://www.youtube.com/watch?v=SYNTH-blind";
  blind.synthetic = false;
  blind.parts[0].content.basis = { frames: false, audio: false };
  const paste = async body => {
    if (!await page.locator(".importer[open]").count()) await page.click(".importer summary");
    await page.fill(".importer textarea", JSON.stringify(body));
    await page.click(".importer >> text=넣기 >> nth=-1");
  };
  await tab("등록");
  await page.waitForSelector("h2:has-text('영상 등록')");
  await paste(blind);
  await page.waitForSelector("text=승인할 수 없습니다");
  assert.equal(await page.locator("text=내가 확인하고 등록").count(), 0);
  assert.ok(await page.isVisible("text=반려"));
  const { answer: form } = await (await page.request.get(`${url}api/videos/yt-SYNTH-blind/packet`)).json();
  await paste({ ...form, decision: "approved" });
  await page.waitForSelector("#notice:has-text('승인할 수 없습니다')");
  await paste(await (await page.request.get(`${url}api/export`)).json());
  await page.waitForSelector("#notice:has-text('검수 결과 파일이 아닙니다')");
  if (shots) await page.screenshot({ path: `${shots}/blind.png`, fullPage: true });
  // An observed one can be approved, but a pasted approval is not called verified.
  blind.parts[0].content.basis.audio = true;
  await tab("등록");
  await page.waitForSelector("h2:has-text('영상 등록')");
  await paste(blind);
  await page.waitForSelector("text=내가 확인하고 등록");
  const { answer: next } = await (await page.request.get(`${url}api/videos/yt-SYNTH-blind/packet`)).json();
  await paste({ ...next, decision: "approved" });
  await page.waitForSelector(".badge:has-text('승인됨 (작성자·원본 확인 안 됨)')");
  await page.click("text=내가 확인하고 등록");
  await page.waitForSelector(".badge:has-text('사용자 승인')");
  await page.click("text=삭제");
  await page.waitForSelector("#count:has-text('3개 중 3개')");

  // Nothing is lost when the program restarts.
  server.kill();
  await new Promise(done => server.once("exit", done));
  url = await serve();
  await page.goto(`${url}#library`);
  await page.waitForSelector("#count:has-text('3개 중 3개')");
  await tab("등록");
  const [file] = await Promise.all([page.waitForEvent("download"), page.click("text=전체 내보내기")]);
  assert.equal(JSON.parse(fs.readFileSync(await file.path(), "utf8")).videos.length, 3);

  // Installable as an app of its own.
  await page.evaluate(() => navigator.serviceWorker.ready);
  const cdp = await context.newCDPSession(page);
  const { errors, manifest } = await cdp.send("Page.getAppManifest");
  assert.deepEqual(errors, []);
  assert.deepEqual([manifest.id, manifest.scope], [`${url}video-archive`, url]);
  const { installabilityErrors } = await cdp.send("Page.getInstallabilityErrors");
  assert.deepEqual(installabilityErrors.filter(e => e.errorId !== "in-incognito"), []);

  // A link shared from another app is filled in but not sent, and does not stay in the address.
  const asked = [];
  context.on("request", r => asked.push(`${r.method()} ${r.url()}`));
  await page.goto(`${url}?title=x&text=${encodeURIComponent("보세요 https://youtu.be/AAAAAAAAAAA")}`);
  await page.waitForSelector("h2:has-text('영상 등록')");
  assert.equal(await page.inputValue("input[type=url]"), "https://youtu.be/AAAAAAAAAAA");
  assert.equal(page.url(), `${url}#add`);
  assert.deepEqual(asked.filter(r => r.startsWith("POST")), []);

  // Records are never kept by the browser. Offline, only the empty screen opens.
  const kept = await page.evaluate(async () => {
    const names = await caches.keys();
    const files = (await Promise.all(names.map(async n => (await (await caches.open(n)).keys()).map(r => r.url)))).flat();
    return { names, files, stores: [{ ...localStorage }, { ...sessionStorage }, await indexedDB.databases()] };
  });
  assert.deepEqual(kept.names, ["video-archive-app-v1"]);
  assert.deepEqual(kept.files.filter(f => f.includes("/api/") || f.includes("?")), []);
  assert.deepEqual(kept.stores, [{}, {}, []]);
  server.kill();
  await new Promise(done => server.once("exit", done));
  await page.goto(`${url}#library`);
  await page.reload();
  await page.waitForSelector("text=프로그램에 연결하지 못했습니다");
  assert.equal(await page.locator(".item").count(), 0);
  url = await serve();

  // Every screen at each size: nothing cut off sideways, every control big enough to touch.
  for (const [name, width, height, colorScheme] of [["phone", 344, 882, "light"], ["unfolded", 690, 829, "light"], ["pc", 1280, 900, "light"], ["cover", 280, 653, "light"], ["dark", 344, 882, "dark"]]) {
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ colorScheme });
    for (const [hash, wait] of [["", ".shelf .item"], ["library", "#items .item"], ["add", "input[type=url]"]]) {
      await page.goto(`${url}#${hash}`);
      await page.waitForSelector(wait);
      await fits(page, `${name}-${hash || "home"}`);
    }
    await page.goto(`${url}#yt-SYNTH-demo2`);
    await page.waitForSelector(".moments");
    for (const s of await page.locator("summary").all()) await s.click();
    await fits(page, `${name}-video`);
  }
  assert.deepEqual(problems, []);

  // Without analysis, which is how the program starts by itself: keep, sort, find and play. YouTube is a stand-in here.
  server.kill();
  await new Promise(done => server.once("exit", done));
  fs.rmSync(path.join(folder, "archive.db"));
  url = await serve("--provider", "keep");
  await context.route("https://i.ytimg.com/**", r => r.fulfill({ path: PICTURE }));
  await context.route("https://www.youtube-nocookie.com/**", r => r.fulfill({ contentType: "text/html", body: "<p>player</p>" }));
  await page.setViewportSize({ width: 344, height: 882 });
  await page.goto(`${url}#add`);
  await page.fill("input[type=url]", "https://youtube.com/shorts/BBBBBBBBBBB");
  await page.fill("label:has-text('제목') input", "성경 통독 <b>1일차</b>");
  await page.click("text=보관하기");
  await page.waitForSelector("h2:has-text('성경 통독 <b>1일차</b>')");
  assert.match(await page.textContent("#view"), /신앙·성경/);
  assert.equal(await page.locator("button", { hasText: /분석|검수/ }).count(), 0);
  await page.click("text=▶ 재생");
  await page.frameLocator(".player.tall iframe").locator("text=player").waitFor();
  await page.click("text=고치기");
  await page.fill("[list=sections]", "아침 말씀");
  await page.click("text=저장 >> nth=-1");
  await page.waitForSelector(".badge:has-text('아침 말씀')");
  await tab("홈");
  await page.waitForSelector(".shelf-head:has-text('아침 말씀')");
  assert.deepEqual(problems, []);
  await browser.close();
}

main().then(() => console.log("browser checks passed"), error => { console.error(error); process.exitCode = 1; })
  .finally(() => {
    server?.kill();
    fs.rmSync(folder, { recursive: true, force: true });
    if (process.exitCode) process.exit();
  });
