// The archive's page over the private sheet in a real browser, inside frames as Google's HTML service makes them (#347). Made-up records only.
// Run by tests/test_video_sheet.py. SHOTS=<directory> also saves screenshots. This is not Google: the frames follow its published limits.
const assert = require("node:assert/strict");
const fs = require("node:fs"), http = require("node:http"), os = require("node:os"), path = require("node:path");
const { chromium } = require("playwright");
const { world, OWNER, OTHER } = require("./video_sheet_world.cjs");
const shots = process.env.SHOTS, SECRET = "합성비밀문장가나다", MEMO = "합성메모라마바", LINK = "https://www.youtube.com/watch?v=SYNTH-demo1";
const folder = fs.mkdtempSync(path.join(os.tmpdir(), "video-sheet-")), TOP = "https://script.example/", INNER = "https://frame.example/";
// developers.google.com/apps-script/guides/html/restrictions, for a script that stands alone.
const SANDBOX = "allow-same-origin allow-forms allow-scripts allow-popups allow-downloads allow-modals allow-popups-to-escape-sandbox allow-top-navigation-by-user-activation";
const analysis = { schema: "video-analysis/1", synthetic: true, url: LINK, provider: "mock", model: "none", prompt: "test/1", analyzed_at: "2026-12-30T00:00:00Z", duration: 60,
  parts: [{ start: 0, end: 60, content: { title: "[가상] 본 영상", summary: `${SECRET} 요약`, category: "기타", tags: ["합성"], topics: [], people: [], unverified: [],
    moments: [{ at: "0:01", text: "첫 장면" }], claims: [], basis: { frames: true, audio: true } } }] };

(async () => {
  const w = world(), asked = [], problems = [];
  w.as(OWNER).setup();
  // Whatever is not answered below has to ask here and is refused.
  const gate = http.createServer((q, a) => { asked.push(q.url); a.writeHead(403).end(); });
  gate.on("connect", (q, s) => { asked.push(q.url); s.on("error", () => {}); s.end("HTTP/1.1 403 Forbidden\r\n\r\n"); });
  await new Promise(done => gate.listen(0, "127.0.0.1", done));
  let who = OWNER;
  async function start(profile) {
    const context = await chromium.launchPersistentContext(path.join(folder, profile), { viewport: { width: 344, height: 882 }, locale: "ko-KR", deviceScaleFactor: shots ? 2 : 1,
      proxy: { server: `http://127.0.0.1:${gate.address().port}` }, args: ["--disable-background-networking", "--disable-component-update"] });
    context.setDefaultTimeout(8000);
    context.on("weberror", e => problems.push(String(e.error())));
    await context.exposeFunction("serve", (name, args) => { try { return { out: w.run(who, name, args) }; } catch (e) { return { error: e.message }; } });
    await context.route(`${TOP}**`, r => r.fulfill({ contentType: "text/html; charset=utf-8", body: `<!DOCTYPE html><title>웹 앱</title><style>html,body,iframe{margin:0;border:0;width:100%;height:100%;display:block}</style><iframe sandbox="${SANDBOX}" src="${INNER}"></iframe>` }));
    // The page is written into a frame of the frame, whose own address is not the script's.
    await context.route(`${INNER}**`, r => r.fulfill({ contentType: "text/html; charset=utf-8", body: `<!DOCTYPE html><style>html,body,iframe{margin:0;border:0;width:100%;height:100%;display:block}</style><iframe id="user"></iframe><script>
      const run = (good, bad) => new Proxy({}, { get: (_, name) => name === "withSuccessHandler" ? f => run(f, bad) : name === "withFailureHandler" ? f => run(good, f)
        : (...args) => { self.serve(name, args).then(r => (r.error ? bad(new Error(r.error)) : good(r.out))); } });
      const inner = document.getElementById("user").contentWindow, html = ${JSON.stringify(w.as(who).doGet().html).replaceAll("</script", "<\\/script")};
      inner.document.open(); inner.google = { script: { run: run() } }; inner.document.write(html); inner.document.close();</script>` }));
    return context;
  }
  async function open(context) {
    const page = await context.newPage();
    await page.goto(TOP);
    const frame = page.frameLocator("iframe").frameLocator("iframe");
    return Object.assign(page, { app: frame, in: () => page.frames().at(-1) });
  }
  const tab = async (page, name) => page.app.locator(`#tabs a:text-is('${name}')`).click();

  let context = await start("owner"), page = await open(context);
  await page.app.locator("text=아직 영상이 없습니다").waitFor();
  assert.match(await page.app.locator("#mode").textContent(), /본인만 보는 비공개 보관함/);
  await page.app.locator("#privacy summary").click();
  assert.match(await page.app.locator("#privacy").textContent(), /드라이브에 자동 백업하지 않습니다.*버전 기록.*병원·환자 자료/);
  if (shots) await page.screenshot({ path: `${shots}/sheet-privacy.png` });
  await page.app.locator("#privacy summary").click();
  await tab(page, "등록");
  await page.app.locator("input[type=url]").fill("https://youtu.be/SYNTH-demo1?si=x");
  await page.app.locator("button:text-is('등록하기')").click();
  await page.app.locator("h2:has-text('SYNTH-demo1')").waitFor();
  assert.equal(await page.app.locator("iframe, #view img, button:has-text('재생'), button:has-text('분석하기')").count(), 0);
  assert.equal(await page.app.locator("#install").isVisible(), false);

  await tab(page, "등록");
  await page.app.locator("text=분석 결과·검수 결과·백업 파일 넣기").click();
  await page.app.locator(".importer textarea").fill(JSON.stringify(analysis));
  await page.app.locator(".importer button:text-is('넣기')").click();
  await page.app.locator("h2:has-text('[가상] 본 영상')").waitFor();
  await page.app.locator("text=내가 확인하고 등록").click();
  await page.app.locator(".badge:has-text('합성 자료 승인')").waitFor();
  await page.app.locator("text=제목·분류·태그·채널·메모 고치기").click();
  await page.app.locator("details textarea").last().fill(MEMO);
  await page.app.locator("button:text-is('저장')").last().click();
  await page.app.locator(`text=내 메모: ${MEMO}`).waitFor();
  assert.equal(page.url(), TOP, "the links stay inside the frame");

  // The browser is started again: the same record is found, at each width.
  await context.close();
  context = await start("owner"); page = await open(context);
  await tab(page, "보관함");
  await page.app.locator("input[type=search]").fill(`${SECRET} ${MEMO}`);
  await page.app.locator("#count:has-text('1개 중 1개')").waitFor();
  for (const width of [280, 344, 690, 1280]) {
    await page.setViewportSize({ width, height: 882 });
    assert.ok(await page.in().evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${width}px`);
    if (shots) await page.screenshot({ path: `${shots}/sheet-${width}.png` });
  }

  // The backup is saved as a file, and what is left in the browser holds nothing.
  await tab(page, "등록");
  const before = w.calls.length, kept = w.text();
  const [download] = await Promise.all([page.waitForEvent("download"), page.app.locator("text=전체 내보내기 (JSON)").click()]);
  const backup = JSON.parse(fs.readFileSync(await download.path(), "utf8"));
  assert.deepEqual([backup.videos.length, backup.videos[0].analyses[0].review.decision], [1, "approved"]);
  // The backup goes to this device only: the server is asked to read, and the sheet stays as it was.
  assert.deepEqual([[...new Set(w.calls.slice(before))].filter(n => !/^bch(Read|Page)$/.test(n)), w.text() === kept, w.created], [[], true, 1]);
  await download.delete();
  const stores = await page.in().evaluate(async () => [localStorage.length, sessionStorage.length, document.cookie, (await caches.keys()).length, (await indexedDB.databases()).length, (await navigator.serviceWorker.getRegistrations().catch(() => [])).length]);
  assert.deepEqual(stores, [0, 0, "", 0, 0, 0]);
  // The page's own code cannot send anything out.
  await page.in().evaluate(async () => {
    const to = "https://outside.example/?x=1";
    navigator.sendBeacon(to, "x");
    await Promise.all([fetch(to, { mode: "no-cors" }).then(() => { throw new Error("sent"); }, () => {}), new Promise(done => { const i = new Image(); i.onerror = done; i.src = to; })]);
  });

  // Can this be a separate app with its own name and icon? The browser reads a manifest only from the address that a person has open, which is Google's.
  const cdp = await context.newCDPSession(page), manifest = async () => (await cdp.send("Page.getAppManifest")).url;
  const declare = () => document.head.append(Object.assign(document.createElement("link"), { rel: "manifest",
    href: `data:application/manifest+json,${encodeURIComponent(JSON.stringify({ name: "x", start_url: `${location.origin}/`, display: "standalone" }))}` }));
  assert.equal(await manifest(), "");
  await page.in().evaluate(declare);
  await page.waitForTimeout(300);
  assert.equal(await manifest(), "", "one inside the frame is not seen");
  await page.evaluate(declare);
  await page.waitForTimeout(300);
  assert.match(await manifest(), /^data:/, "on the outer page, where the script cannot write, it would be");

  // Another account, and the owner after losing the right to it: nothing stays on the screen.
  who = OTHER;
  await tab(page, "보관함");
  await page.app.locator("#closed").waitFor();
  assert.doesNotMatch(await page.app.locator("body").textContent(), /합성비밀|합성메모|본 영상/);
  const others = await start("other"), stranger = await open(others);
  await stranger.app.locator("#closed").waitFor();
  if (shots) await stranger.screenshot({ path: `${shots}/sheet-refused.png` });
  await others.close();
  who = OWNER;

  page = await open(context);
  page.on("dialog", d => d.accept());
  await page.app.locator(".item").first().click();
  await page.app.locator("button:text-is('삭제')").click();
  await page.app.locator("#count:has-text('아직 영상이 없습니다')").waitFor();
  assert.doesNotMatch(w.text(), /합성|SYNTH-/);
  await context.close();

  const holding = fs.readdirSync(folder, { recursive: true, withFileTypes: true }).filter(f => f.isFile()).map(f => path.join(f.parentPath, f.name))
    .filter(f => { const body = fs.readFileSync(f); return [SECRET, MEMO].some(x => body.includes(Buffer.from(x)) || body.includes(Buffer.from(x, "utf16le"))); });
  assert.deepEqual(holding, []);
  assert.deepEqual(asked.filter(a => !/^(.*\.)?(google|googleapis|gvt1|gstatic)\.com:443$/.test(a)), [], "the page asks nothing outside");
  console.log(`the browser program's own attempts: ${[...new Set(asked)].join(", ") || "none"}`);
  assert.deepEqual(problems, []);
  gate.close();
})().then(() => console.log("browser checks passed"), error => { console.error(error); process.exitCode = 1; })
  .finally(() => { fs.rmSync(folder, { recursive: true, force: true, maxRetries: 5 }); process.exit(); });
