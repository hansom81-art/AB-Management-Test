// ‘이과장’ on the home screen (#392): one press to the owner's private records and back, in a real browser.
// The private app is its real code over a made-up sheet (shared_schedule_world.cjs). Run by tests/test_work_records.py.
// SHOTS=<directory> also saves screenshots. SITE=<url> checks the deployed home screen instead of this copy.
const assert = require("node:assert/strict"), fs = require("node:fs"), http = require("node:http"), path = require("node:path");
const { chromium } = require("playwright");
const { world, OWNER, OTHER } = require("./shared_schedule_world.cjs");
const DOCS = path.join(__dirname, "../docs"), BASE = "/AB-Management-Test/", shots = process.env.SHOTS;
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".webmanifest": "application/manifest+json", ".json": "application/json" };
const APP = "https://script.google.com/macros/s/SYNTHETIC/exec", CARD = ".cards .own", KEEP = "ab-workspace.links";
const MADE_UP = /가상|수리 업체|수도꼭지|예시/; // words of the made-up records

const server = http.createServer((request, reply) => {
  let name = decodeURIComponent(request.url.split("?")[0]);
  if (name.endsWith("/")) name += "index.html";
  const file = path.join(DOCS, name.slice(BASE.length));
  if (!name.startsWith(BASE) || !file.startsWith(DOCS) || !fs.existsSync(file)) return reply.writeHead(404).end();
  reply.writeHead(200, { "Content-Type": TYPES[path.extname(file)] }).end(fs.readFileSync(file));
});

(async () => {
  await new Promise(done => server.listen(0, "127.0.0.1", done));
  const url = process.env.SITE ?? `http://localhost:${server.address().port}${BASE}workspace/`;
  const R = await import("../docs/workspace/records.js"), demo = (await import("../docs/workspace/recorddemo.js")).default;
  const w = world("work-records"), browser = await chromium.launch();
  w.as(OWNER).setup();
  w.tabs["기록"].push(...demo.map(d => [d.id, d.day, R.REC_HOWS[d.how], d.at, d.body]));
  const before = JSON.stringify(w.tabs["기록"]);

  /** who: the Google account of this browser, or null when nobody is signed in. */
  async function open(who, width, options = {}) {
    const context = await browser.newContext({ viewport: { width, height: 882 }, locale: "ko-KR", timezoneId: "Asia/Seoul", deviceScaleFactor: shots ? 2 : 1, ...options }), page = await context.newPage();
    page.setDefaultTimeout(8000);
    Object.assign(page, { problems: [], asked: [] });
    page.on("pageerror", e => page.problems.push(e.message));
    await context.exposeFunction("serve", (name, args) => { try { return { out: w.as(who)[name](...args) }; } catch (e) { return { error: e.message }; } });
    await context.addInitScript(() => {
      if (location.hostname !== "script.google.com") return;
      const run = (good, bad) => new Proxy({}, { get: (_, name) => name === "withSuccessHandler" ? f => run(f, bad) : name === "withFailureHandler" ? f => run(good, f)
        : (...args) => { self.serve(name, args).then(r => (r.error ? bad(new Error(r.error)) : good(r.out))); } });
      self.google = { script: { run: run() } };
    });
    const html = body => ({ contentType: "text/html; charset=utf-8", body });
    await context.route("https://script.google.com/**", route => {
      const asked = new URL(route.request().url());
      page.asked.push(asked.href);
      return who ? route.fulfill(html(w.as(who).doGet({ parameter: Object.fromEntries(asked.searchParams) }).html))
        : route.fulfill({ status: 302, headers: { location: `https://accounts.google.com/signin?continue=${encodeURIComponent(asked.href)}` } });
    });
    await context.route("https://accounts.google.com/**", route => route.fulfill(html("<title>login</title>")));
    await page.goto(url);
    await page.waitForSelector(CARD);
    return page;
  }
  const register = async page => { await page.evaluate(([k, a]) => localStorage.setItem(k, JSON.stringify({ records: { days: a } })), [KEEP, APP]); await page.reload(); await page.waitForSelector(CARD); };
  const back = async page => { await page.goBack(); await page.waitForSelector(CARD); assert.match(page.url(), /workspace\/(#home)?$/); };
  const fits = async (page, name) => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name}: wider than the screen`);
  const shot = (page, name) => (shots ? page.screenshot({ path: `${shots}/${name}.png`, fullPage: true }) : null);

  for (const [name, width, options] of [["phone", 344], ["fold", 690], ["pc", 1280], ["dark", 344, { colorScheme: "dark" }]]) {
    const page = await open(OWNER, width, options);
    assert.equal(await page.textContent(`${CARD} strong`), "이과장");
    assert.ok((await page.locator(CARD).boundingBox()).height >= 44);
    // Not connected: it says so, shows no example, and takes the address once.
    await page.click(CARD);
    await page.waitForSelector(".system");
    assert.match(page.url(), /#mine$/);
    assert.equal(await page.textContent("h2.title"), "이과장");
    assert.match(await page.textContent("main"), /아직 연결되지 않았습니다. 자료가 없다는 뜻이 아닙니다.*다시 설치하지 않습니다.*Google 계정으로 로그인해야/s);
    assert.doesNotMatch(await page.textContent("main"), MADE_UP);
    await fits(page, `${name} not connected`);
    await shot(page, `mine-${name}-connect`);
    await page.click("text=링크 등록");
    await page.fill("[data-link=days]", "https://script.google.com.example.com/macros/s/SYNTHETIC/exec");
    await page.click("button[type=submit]");
    assert.equal(await page.evaluate(k => localStorage.getItem(k), KEEP), null, "a strange address is not kept");
    await page.fill("[data-link=days]", APP);
    await page.click("button[type=submit]");
    await page.waitForSelector("text=이 기기에 연결되어 있습니다");
    await page.click(".up");
    await page.waitForSelector(CARD);
    await shot(page, `mine-${name}-home`);

    // One press, in this window: the real private page. Every kind of record, one day, the search, what is left to do.
    await page.click(CARD);
    await page.waitForSelector(".records");
    assert.ok(page.url().startsWith(APP));
    assert.equal(page.context().pages().length, 1, "no other window");
    await page.fill(".records [placeholder^='12/21']", "2026-12-21");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => /12월 21일/.test(document.querySelector("#day")?.textContent));
    const day = await page.textContent(".records .day");
    for (const kind of ["업무 통화: 검색 범위 수집", "가상 설비업체 통화", "업무 대화", "업무 검색", "조치", "기억할 것", "요청·할 일", "일정"]) assert.ok(day.includes(kind), `${name}: ${kind}`);
    await fits(page, `${name} records`);
    await page.fill("[type=search]", "설비업체 통화");
    assert.match(await page.textContent("#found"), /찾은 자료 1건/);
    await page.fill("[type=search]", "없는 낱말");
    assert.match(await page.textContent(".records .day"), /맞는 자료가 없습니다/);
    await page.click(".records >> text=남은 할 일과 일정");
    assert.match(await page.textContent("#found"), /남은 할 일과 일정 [1-9]/);
    await back(page);
    await page.click(CARD); // and again, without registering
    await page.waitForSelector(".records");
    await back(page);

    // Nothing of the records stays in the public app.
    await page.evaluate(() => navigator.serviceWorker.ready);
    const kept = await page.evaluate(async () => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, await Promise.all((await caches.keys()).map(async k => (await (await caches.open(k)).keys()).map(r => r.url)))]));
    assert.ok(!MADE_UP.test(kept) && !kept.includes(`${APP}?`), kept);
    // Without a connection it stays here and says why.
    await page.context().setOffline(true);
    await page.click(CARD);
    await page.waitForSelector("[role=status]:has-text('이과장 자료를 열지 못했습니다')");
    assert.match(page.url(), /workspace\/(#home)?$/);
    await page.context().setOffline(false);
    // The way through 경영지원 통합관리 is still there.
    await page.click("main a[href='#manage']");
    await page.click("main .list a[href='#records']");
    await page.waitForFunction(() => document.querySelector("h2.title").textContent === "날짜별 개인 업무자료");
    // Another person signed in on staff/: the owner's address is neither shown nor opened.
    await page.evaluate(() => localStorage.setItem("ab-workspace.other", "1"));
    await page.goto("about:blank"); await page.goto(url);
    page.asked.length = 0;
    await page.click(CARD);
    await page.waitForSelector("text=링크를 숨겼습니다");
    assert.ok(!(await page.content()).includes("SYNTHETIC"));
    assert.deepEqual([page.asked, page.problems], [[], []], name);
    await page.context().close();
  }

  // Nobody is signed in: Google asks, and going back leads home. Another account: refused, and nothing is shown.
  let page = await open(null, 344);
  await register(page);
  await page.click(CARD);
  await page.waitForURL(/^https:\/\/accounts\.google\.com\//);
  await back(page);
  await page.context().close();
  page = await open(OTHER, 344);
  await register(page);
  await page.click(CARD);
  await page.waitForSelector("text=본인만 볼 수 있습니다");
  assert.equal(await page.locator(".records").count(), 0);
  assert.doesNotMatch(await page.textContent("main"), MADE_UP);
  await back(page);
  await page.context().close();
  assert.equal(JSON.stringify(w.tabs["기록"]), before, "looking changed no record");

  // The address goes to another device by one link, to its own place and not to another system's.
  const first = await open(OWNER, 344, { permissions: ["clipboard-read", "clipboard-write"] });
  await register(first);
  await first.goto(`${url}#mine`);
  await first.evaluate(() => Object.defineProperty(navigator, "share", { value: undefined, configurable: true }));
  await first.click("text=다른 기기로 주소 보내기");
  await first.waitForSelector("text=복사했습니다");
  const link = (await first.evaluate(() => navigator.clipboard.readText())).trim().split("\n").pop();
  assert.equal(link, `${url}#mine=${encodeURIComponent(APP)}`);
  const second = await open(OWNER, 344);
  await second.goto(link);
  await second.waitForSelector("form");
  assert.match(second.url(), /#mine$/, "the address does not stay in the address bar");
  assert.equal(await second.evaluate(k => localStorage.getItem(k), KEEP), null, "nothing is kept before the press");
  await second.click("button[type=submit]");
  assert.deepEqual(await second.evaluate(k => JSON.parse(localStorage.getItem(k)), KEEP), { records: { days: APP } });
  // The same for the shared schedule, whose link used to lead to a page that did not read it.
  await second.goto(`${url}plan/#add=${encodeURIComponent(APP)}`);
  await second.click("button[type=submit]");
  assert.deepEqual(await second.evaluate(k => JSON.parse(localStorage.getItem(k)), KEEP), { records: { days: APP }, schedule: { plan: APP } });
  // A link sent before #394 with the board (#393) and the owner's records keep apart, whichever comes first.
  const BOARD = "artifact/SYNTHETICsynthetic1234", all = { records: { days: APP }, schedule: { plan: APP }, requests: { dashboard: `https://claude.ai/${BOARD}` } };
  await second.goto("about:blank"); await second.goto(`${url}#board=${BOARD}`);
  await second.waitForSelector(CARD);
  assert.deepEqual(await second.evaluate(k => JSON.parse(localStorage.getItem(k)), KEEP), all);
  assert.equal(await second.getAttribute(CARD, "href"), `${APP}?d=`);
  assert.equal(await second.getAttribute(".cards .item", "href"), "#ledger"); // the board is kept and not opened (#394)
  await second.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await second.evaluate(a => self.requestDoor.set(a), `${APP}-ledger`.replace("/exec-ledger", "-ledger/exec")); await second.reload();
  await second.click("text=내 다른 기기로 대장 보내기");
  await second.waitForSelector("text=복사했습니다");
  const given = decodeURIComponent(await second.evaluate(() => navigator.clipboard.readText()));
  assert.ok(given.includes("-ledger/exec?v=ledger") && !given.split("\n").some(l => l.endsWith(APP)), "no address of the records");
  const third = await open(OWNER, 1280);
  await third.goto("about:blank"); await third.goto(`${url}#board=${BOARD}`);
  await third.waitForSelector(CARD);
  assert.equal(await third.getAttribute(CARD, "href"), "#mine", "a colleague gets the board only");
  await third.goto(link);
  await third.click("button[type=submit]");
  assert.deepEqual(await third.evaluate(k => JSON.parse(localStorage.getItem(k)), KEEP), { requests: all.requests, records: all.records });
  assert.deepEqual([...first.problems, ...second.problems, ...third.problems], []);

  // The sheet without any record: an empty archive says that nothing was collected.
  w.tabs["기록"].splice(1);
  await second.goto(url);
  await second.click(CARD);
  await second.waitForSelector(".records");
  assert.match(await second.textContent(".records .day"), /수집 안 됨/);
  assert.equal(await second.locator(".records .day > .list").count(), 0);
  await browser.close();
  server.close();
})().catch(error => { console.error(error); process.exit(1); });
