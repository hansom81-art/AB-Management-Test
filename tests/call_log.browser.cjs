// Real-browser checks, run by tests/test_call_log.py where Playwright is installed.
// Set SHOTS=<directory> to also save screenshots.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { chromium } = require("playwright");

const APP = "prototypes/call-log";
const SECRET = "복사용지";
const TABS = ["days", "open", "search"];
const NOW = new Date("2026-12-25T13:00:00+09:00");
const shots = process.env.SHOTS;
const servers = [];
const inbox = fs.mkdtempSync(path.join(os.tmpdir(), "call-log-"));

async function serve(...args) {
  const child = spawn("python3", [`${APP}/serve.py`, "--port", "0", ...args]);
  servers.push(child);
  return new Promise((done, fail) => {
    child.stdout.once("data", d => done(String(d).trim()));
    child.once("exit", () => fail(new Error("server did not start")));
  });
}

async function open(browser, url, { fixed = true, ...options } = {}) {
  const context = await browser.newContext({ viewport: { width: 344, height: 882 }, locale: "ko-KR", ...options });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  if (fixed) await page.clock.setFixedTime(NOW);
  page.problems = [];
  page.on("pageerror", e => page.problems.push(e.message));
  page.on("console", m => { if (!m.text().includes("401")) page.problems.push(m.text()); });
  await page.goto(url);
  await page.click("#login");
  await page.waitForSelector(".call");
  return page;
}

const stored = page => page.evaluate(async () => {
  let text = JSON.stringify([{ ...localStorage }, { ...sessionStorage }, await indexedDB.databases(), location.href]);
  const urls = [];
  for (const name of await caches.keys()) {
    const cache = await caches.open(name);
    for (const request of await cache.keys()) {
      urls.push(new URL(request.url).pathname);
      text += await (await cache.match(request)).text();
    }
  }
  return { text, urls };
});
const count = async page => page.textContent("#results > p");

async function main() {
  const browser = await chromium.launch();
  const url = await serve();

  // Every screen at each size: nothing cut off sideways, every control big enough to touch.
  for (const [name, width, height, extra] of [["folded", 344, 882], ["unfolded", 690, 829], ["pc", 1280, 800],
    ["dark", 344, 882, { colorScheme: "dark" }]]) {
    const page = await open(browser, url, { viewport: { width, height }, deviceScaleFactor: shots ? 2 : 1, ...extra });
    for (const tab of TABS) {
      await page.click(`#tab-${tab}`);
      if (tab === "days") for (const s of await page.locator("summary").all()) await s.click();
      const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      assert.ok(wide <= 0, `${name} ${tab}: ${wide}px too wide`);
      const small = await page.$$eval("button:not([hidden]), input, select, summary", all => all
        .filter(b => b.offsetParent && b.getBoundingClientRect().height < 44).map(b => b.textContent));
      assert.deepEqual(small, [], `${name} ${tab}`);
      if (shots) await page.screenshot({ path: `${shots}/${name}-${tab}.png`, fullPage: tab === "days" });
    }
    assert.deepEqual(page.problems, [], name);
    await page.context().close();
  }

  // The sample shows each rule: dates, update, exclusions, errors.
  let page = await open(browser, url);
  assert.deepEqual(await page.locator(".day h2").allTextContents(),
    ["12월 25일 (금)", "12월 24일 (목)", "12월 23일 (수)", "12월 22일 (화)", "12월 21일 (월)"]);
  const all = await page.textContent("#opened");
  assert.match(all, /납품 요일을 바꿨다/);
  for (const hidden of ["무관한 대화", "제삼자 정보", "syn-call-0003"]) assert.ok(!all.includes(hidden), hidden);
  assert.match(await page.textContent("#asof"), /12\. 25\. 12:00/);
  assert.ok(!(await page.textContent("#call-syn-call-0002")).includes("기한 지남"), "finished work is not late");
  assert.match(await page.textContent("#doubts"), /갱신 오류 1건 · 분류 보류 1건.*통화 시각 오류 \(syn-call-0008\).*syn-call-0006/s);

  // Open items: grouped by how certain the date is, each leading to its call.
  await page.click("#tab-open");
  assert.deepEqual(await page.locator(".group h2").allTextContents(), ["확정 기한 2", "미확정 기한 2", "기한 없음 2"]);
  assert.match(await page.textContent(".card >> nth=0"), /견적서 받아서 검토하기.*기한 지남/s);
  await page.click(".card >> nth=0 >> .link");
  assert.equal(await page.evaluate(() => document.activeElement.closest(".call[open]").id), "call-syn-call-0001");

  // Search survives unfolding the phone.
  await page.click("#tab-search");
  await page.fill("input", "견적");
  await page.setViewportSize({ width: 690, height: 829 });
  assert.equal(await page.inputValue("input"), "견적");
  assert.equal(await count(page), "통화 1건");
  await page.fill("input", "");
  await page.selectOption("select >> nth=0", "가온설비 (가상)");
  assert.equal(await count(page), "통화 2건");
  await page.selectOption("select >> nth=1", { label: "담당 라 · 가온설비 (가상)" });
  assert.equal(await count(page), "통화 1건");

  // The browser accepts the install information.
  const cdp = await page.context().newCDPSession(page);
  assert.deepEqual((await cdp.send("Page.getAppManifest")).errors, []);
  const { installabilityErrors } = await cdp.send("Page.getInstallabilityErrors");
  assert.deepEqual(installabilityErrors.filter(e => e.errorId !== "in-incognito"), []);

  // The service worker holds screen files only.
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await page.waitForSelector(".call");
  const kept = await stored(page);
  assert.ok(kept.urls.includes("/app.js"));
  assert.ok(!kept.urls.some(u => u.includes("api")));
  assert.ok(!kept.text.includes(SECRET));

  // Refresh while offline keeps the list and says it is old; opening offline shows nothing.
  await page.context().setOffline(true);
  await page.click("#refresh");
  await page.waitForSelector("#fresh .warn");
  assert.match(await page.textContent("#fresh .warn"), /새로고침하지 못했습니다\. 13:00/);
  assert.ok(await page.$(".call"));
  await page.reload();
  await page.waitForSelector("#notice:not([hidden])");
  assert.match(await page.textContent("#notice"), /인터넷이 필요합니다/);
  assert.equal(await page.$(".call"), null);
  await page.context().setOffline(false);

  // Logout clears the page, and neither reload nor the back button brings it back.
  await page.reload();
  await page.waitForSelector(".call");
  await page.click("#logout");
  await page.waitForSelector("#locked:not([hidden])");
  assert.equal(await page.textContent("#view") + await page.textContent("#fresh"), "");
  await page.reload();
  await page.goto("about:blank");
  await page.goBack();
  await page.waitForSelector("#login");
  assert.equal(await page.$(".call"), null);
  await page.context().close();

  // New files appear on refresh; a broken one is reported and the old calls stay.
  for (const f of fs.readdirSync(`${APP}/synthetic`)) fs.copyFileSync(`${APP}/synthetic/${f}`, path.join(inbox, f));
  page = await open(browser, await serve("--inbox", inbox));
  const next = { schema: "call-batch/1", synthetic: true, generated_at: "2026-12-25T12:30:00+09:00", calls: [
    { ref: "syn-call-0009", revision: 1, kind: "business", started_at: "2026-12-25T12:10:00+09:00", summary: { text: "새로 들어온 통화" } },
    { ref: "syn-call-0002", revision: 3, kind: "personal" }] };
  fs.writeFileSync(path.join(inbox, "batch-003.json"), JSON.stringify(next));
  await page.click("#call-syn-call-0005 summary");
  await page.click("#refresh");
  await page.waitForSelector("#call-syn-call-0009");
  assert.ok(await page.$("#call-syn-call-0005[open]"), "refresh keeps the open call");
  assert.equal(await page.$("#call-syn-call-0002"), null);
  assert.match(await page.textContent("#asof"), /12:30/);
  fs.writeFileSync(path.join(inbox, "batch-004.json"), "{");
  await page.click("#refresh");
  await page.waitForSelector("#fresh .warn");
  assert.match(await page.textContent("#fresh .warn"), /읽지 못한 갱신 파일이 1개/);
  assert.ok(await page.$("#call-syn-call-0009"));
  if (shots) await page.screenshot({ path: `${shots}/error.png` });
  await page.clock.setFixedTime(new Date("2026-12-28T13:00:00+09:00"));
  await page.reload();
  await page.waitForSelector(".call");
  assert.match(await page.textContent("#fresh"), /3일 넘게 갱신되지 않았습니다/);
  await page.context().close();

  // Expiry locks an open screen without any action.
  page = await open(browser, await serve("--idle", "2"), { fixed: false });
  await page.waitForSelector("#locked:not([hidden])");
  assert.match(await page.textContent("#why"), /사용 시간이 끝나/);
  assert.equal(await page.textContent("#view"), "");

  await browser.close();
}

main().then(() => console.log("browser checks passed"), error => { console.error(error); process.exitCode = 1; })
  .finally(() => {
    for (const s of servers) s.kill();
    fs.rmSync(inbox, { recursive: true, force: true });
    if (process.exitCode) process.exit();
  });
