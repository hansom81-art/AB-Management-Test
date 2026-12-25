// Real-browser checks, run by tests/test_archive_ui.py where Playwright is installed.
// Set SHOTS=<directory> to also save screenshots.
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { chromium } = require("playwright");

const SECRET = "골짜기는 지나가는";
const TABS = ["연대기", "반복", "찾기", "성찰", "간직한 말"];
const shots = process.env.SHOTS;
const servers = [];

async function serve(...args) {
  const child = spawn("python3", ["prototypes/archive-ui/serve.py", "--port", "0", ...args]);
  servers.push(child);
  const url = await new Promise((done, fail) => {
    child.stdout.once("data", d => done(String(d).trim()));
    child.once("exit", () => fail(new Error("server did not start")));
  });
  return url;
}

async function open(browser, url, options = {}) {
  const context = await browser.newContext({ viewport: { width: 344, height: 882 }, locale: "ko-KR", ...options });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.problems = [];
  page.on("pageerror", e => page.problems.push(e.message));
  page.on("console", m => { if (!m.text().includes("401")) page.problems.push(m.text()); });
  await page.goto(url);
  await page.click("#login");
  await page.waitForSelector(".entry");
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

async function main() {
  const browser = await chromium.launch();
  const url = await serve();

  // Every screen at each size: nothing cut off sideways, every control big enough to touch.
  for (const [name, width, height, extra] of [["folded", 344, 882], ["unfolded", 690, 829], ["pc", 1280, 800],
    ["dark", 344, 882, { colorScheme: "dark" }]]) {
    const page = await open(browser, url, { viewport: { width, height }, deviceScaleFactor: shots ? 2 : 1, ...extra });
    for (const [i, tab] of TABS.entries()) {
      await page.click(`#tabs >> text="${tab}"`);
      const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      assert.ok(wide <= 0, `${name} ${tab}: ${wide}px too wide`);
      const small = await page.$$eval("button:not([hidden]), input", all => all
        .filter(b => b.offsetParent && b.getBoundingClientRect().height < 44).map(b => b.textContent));
      assert.deepEqual(small, [], `${name} ${tab}`);
      if (shots) await page.screenshot({ path: `${shots}/${name}-${i}.png` });
    }
    assert.deepEqual(page.problems, [], name);
    await page.context().close();
  }

  // Unfolding keeps the screen, the typed words and the result.
  const page = await open(browser, url);
  await page.click('#tabs >> text="찾기"');
  await page.fill("input", "기도 막막할");
  await page.setViewportSize({ width: 690, height: 829 });
  assert.equal(await page.inputValue("input"), "기도 막막할");
  assert.equal(await page.textContent("#results > p"), "기록 2개");
  await page.click('.chips >> text="누가복음 15"');
  assert.equal(await page.textContent("#results > p"), "기록 0개");

  // Evidence opens the original record.
  await page.click('#tabs >> text="간직한 말"');
  await page.click('.chips >> text="지칠 때"');
  assert.equal(await page.locator(".phrase").count(), 2);
  await page.click(".phrase:has-text('골짜기') .link");
  assert.equal(await page.evaluate(() => document.activeElement.id), "record-7");

  // The browser accepts the install information.
  const cdp = await page.context().newCDPSession(page);
  const { errors } = await cdp.send("Page.getAppManifest");
  assert.deepEqual(errors, []);
  const { installabilityErrors } = await cdp.send("Page.getInstallabilityErrors");
  assert.deepEqual(installabilityErrors.filter(e => e.errorId !== "in-incognito"), []);

  // The service worker holds screen files only.
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await page.waitForSelector(".entry");
  const kept = await stored(page);
  assert.ok(kept.urls.includes("/app.js"));
  assert.ok(!kept.urls.some(u => u.includes("api")));
  assert.ok(!kept.text.includes(SECRET));

  // A gateway login page is never stored in place of the app.
  await page.context().route("**/style.css", route => route.request().serviceWorker()
    ? route.fulfill({ status: 302, headers: { location: "/icons/icon-192.png" } }) : route.continue());
  await page.evaluate(() => fetch("style.css").catch(() => {}));
  await page.context().unroute("**/style.css");
  assert.ok((await page.evaluate(async () => (await caches.match("style.css")).text())).startsWith(":root"));

  // Deleting asks first, then removes the record and what was derived from it.
  await page.click("#record-7 .quiet");
  await page.click("#keep");
  assert.ok(await page.$("#record-7"));
  await page.click("#record-7 .quiet");
  await page.click("#erase");
  await page.waitForSelector("#record-7", { state: "detached" });
  for (const tab of TABS) {
    await page.click(`#tabs >> text="${tab}"`);
    assert.ok(!(await page.textContent("#view")).includes(SECRET), tab);
  }

  // Offline: the app opens but shows no records.
  await page.context().setOffline(true);
  await page.reload();
  await page.waitForSelector("#notice:not([hidden])");
  assert.match(await page.textContent("#notice"), /인터넷이 필요합니다/);
  assert.equal(await page.$(".entry"), null);
  await page.context().setOffline(false);

  // Logout clears the page, and neither reload nor the back button brings it back.
  await page.reload();
  await page.waitForSelector(".entry");
  await page.click("#logout");
  await page.waitForSelector("#locked:not([hidden])");
  assert.equal(await page.textContent("#view"), "");
  await page.reload();
  await page.goto("about:blank");
  await page.goBack();
  await page.waitForSelector("#login");
  assert.equal(await page.$(".entry"), null);
  await page.context().close();

  // Expiry locks an open screen without any action.
  const short = await open(browser, await serve("--idle", "2"));
  await short.waitForSelector("#locked:not([hidden])", { timeout: 8000 });
  assert.match(await short.textContent("#why"), /사용 시간이 끝나/);
  assert.equal(await short.textContent("#view"), "");

  await browser.close();
}

main().then(() => console.log("browser checks passed"), error => { console.error(error); process.exitCode = 1; })
  .finally(() => { for (const s of servers) s.kill(); if (process.exitCode) process.exit(); });
