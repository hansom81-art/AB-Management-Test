// Real-browser checks, run by tests/test_media_studio.py with a stand-in engine.
// Set SHOTS=<directory> to also save screenshots.
const assert = require("node:assert/strict");
const { chromium } = require("playwright");
const [url, code] = process.argv.slice(2);
const shots = process.env.SHOTS;
const SIZES = [["344", 344, 882], ["430", 430, 932], ["690", 690, 829], ["960", 960, 800], ["1280", 1280, 800]];

async function fits(page, name) {
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  assert.ok(wide <= 0, `${name}: ${wide}px too wide`);
  const small = await page.$$eval("button, a.button, input, select, textarea", all =>
    all.filter(n => n.offsetParent && n.getBoundingClientRect().height < 43.5).map(n => n.outerHTML));
  assert.deepEqual(small, [], name);
}

(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 344, height: 882 }, locale: "ko-KR", deviceScaleFactor: shots ? 2 : 1 });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const problems = [], outside = [];
  page.on("pageerror", e => problems.push(e.message));
  page.on("request", r => { if (!r.url().startsWith(url)) outside.push(r.url()); });
  await page.goto(url);
  await page.waitForSelector("#login:not([hidden])");
  await fits(page, "login");
  if (shots) await page.screenshot({ path: `${shots}/login.png` });
  await page.fill("#code", "wrong");
  await page.click("#login button");
  await page.waitForSelector("text=연결 코드가 다릅니다");
  await page.fill("#code", code);
  await page.keyboard.press("Enter");
  await page.waitForSelector("#empty:not([hidden])");

  const ask = async text => { await page.fill("#prompt", text); await page.click("#ask .main"); };
  await ask("a boat");
  await page.waitForSelector("article img");
  await ask("fail");
  await page.waitForSelector("text=엔진이 오류로 멈췄습니다");
  await ask("bad < sign");
  await page.waitForSelector("text=기호는 쓸 수 없습니다");
  await ask("slow");
  await page.waitForSelector("text=2/8단계");
  for (const colorScheme of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme });
    for (const [name, width, height] of SIZES) {
      await page.setViewportSize({ width, height });
      await fits(page, `${colorScheme} ${name}`);
      if (shots) await page.screenshot({ path: `${shots}/${colorScheme}-${name}.png`, fullPage: true });
    }
  }
  await page.setViewportSize({ width: 344, height: 882 });
  await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
  await fits(page, "200% text");
  await page.evaluate(() => { document.documentElement.style.fontSize = ""; });
  await page.click("text=멈추기");
  await page.waitForSelector("article:has-text('slow') >> text=멈춤");
  page.on("dialog", d => d.accept());
  await page.click("article:has-text('fail') >> text=삭제");
  await page.waitForSelector("article:has-text('fail')", { state: "detached" });

  // Lost connection is said, and the screen recovers by itself.
  await context.setOffline(true);
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await page.waitForSelector("#problem:not([hidden])");
  await context.setOffline(false);
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await page.waitForSelector("#problem", { state: "hidden" });

  await page.reload();
  await page.waitForSelector("article img");  // still signed in
  assert.deepEqual(problems, []);
  assert.deepEqual(outside, []);
  await browser.close();
})().catch(error => { console.error(error); process.exit(1); });
