// Real-browser checks of docs/logos, served under the same path as GitHub Pages.
// Run by tests/test_logos_demo.py. Set SHOTS=<directory> to also save screenshots.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { chromium } = require("playwright");

const DOCS = path.join(__dirname, "..", "docs");
const BASE = "/AB-Management-Test/";
const TABS = ["연대기", "반복", "찾기", "성찰", "간직한 말"];
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png",
  ".svg": "image/svg+xml", ".webmanifest": "application/manifest+json", ".json": "application/json" };
const shots = process.env.SHOTS;
let change = body => body; // lets a check pretend that another version was deployed

const server = http.createServer((request, reply) => {
  let name = decodeURIComponent(request.url.split("?")[0]);
  if (name.endsWith("/")) name += "index.html";
  const file = path.join(DOCS, name.slice(BASE.length));
  if (!name.startsWith(BASE) || !file.startsWith(DOCS) || !fs.existsSync(file)) return reply.writeHead(404).end();
  const body = fs.readFileSync(file);
  reply.writeHead(200, { "Content-Type": TYPES[path.extname(file)], "Cache-Control": "max-age=600" });
  reply.end(name.includes("/logos/") && /\.(html|js)$/.test(name) ? change(String(body)) : body);
});

async function open(browser, url, options = {}) {
  const context = await browser.newContext({ viewport: { width: 344, height: 882 }, locale: "ko-KR", ...options });
  await context.route("https://**", route => route.abort()); // NEXUS would ask GitHub
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.problems = [];
  page.asked = [];
  page.on("pageerror", e => page.problems.push(e.message));
  page.on("console", m => page.problems.push(m.text()));
  context.on("request", r => page.asked.push(`${r.method()} ${r.url()}`));
  await page.goto(url);
  await page.waitForSelector(".entry");
  return page;
}
const cacheNames = page => page.evaluate(async () => (await caches.keys()).sort());

async function main() {
  await new Promise(done => server.listen(0, "127.0.0.1", done));
  const root = `http://localhost:${server.address().port}${BASE}`;
  const url = `${root}logos/`;
  const browser = await chromium.launch();

  for (const [name, width, height, extra] of [["folded", 344, 882], ["unfolded", 690, 829], ["pc", 1280, 800],
    ["dark", 344, 882, { colorScheme: "dark" }]]) {
    const page = await open(browser, url, { viewport: { width, height }, deviceScaleFactor: shots ? 2 : 1, ...extra });
    for (const [i, tab] of TABS.entries()) {
      await page.click(`#tabs >> text="${tab}"`);
      const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      assert.ok(wide <= 0, `${name} ${tab}: ${wide}px too wide`);
      const small = await page.$$eval("button, input", all => all
        .filter(b => b.offsetParent && b.getBoundingClientRect().height < 44).map(b => b.textContent));
      assert.deepEqual(small, [], `${name} ${tab}`);
      // The label stays on screen while scrolling, and nothing offers to change or add records.
      await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
      const label = await page.locator("#fake").boundingBox();
      assert.ok(label.y >= 0 && label.y < 5, `${name} ${tab}: label at ${label.y}`);
      assert.match(await page.textContent("#fake"), /시험용 가상 기록/);
      assert.equal(await page.locator("button:visible", { hasText: /삭제|로그아웃|올리기|추가/ }).count(), 0);
      assert.equal(await page.locator("input:not([type=search]), textarea, form, [contenteditable]").count(), 0);
      await page.evaluate(() => scrollTo(0, 0));
      if (shots) await page.screenshot({ path: `${shots}/${name}-${i}.png` });
    }
    assert.equal(await page.evaluate(() => getComputedStyle(document.body).backgroundColor), "rgb(250, 249, 246)", name);
    assert.deepEqual(page.problems, [], name);
    await page.context().close();
  }

  const page = await open(browser, url);
  await page.click('#tabs >> text="찾기"');
  await page.fill("input", "기도 막막할");
  await page.setViewportSize({ width: 690, height: 829 });
  assert.equal(await page.textContent("#results > p"), "기록 2개");
  await page.click('#tabs >> text="간직한 말"');
  await page.click(".phrase:has-text('골짜기') .link");
  assert.equal(await page.evaluate(() => document.activeElement.id), "record-7");
  await page.evaluate(() => navigator.serviceWorker.ready);

  // Installable, and an app of its own next to NEXUS.
  const cdp = await page.context().newCDPSession(page);
  const { errors, manifest } = await cdp.send("Page.getAppManifest");
  assert.deepEqual(errors, []);
  const { installabilityErrors } = await cdp.send("Page.getInstallabilityErrors");
  assert.deepEqual(installabilityErrors.filter(e => e.errorId !== "in-incognito"), []);
  assert.deepEqual([manifest.id, manifest.startUrl, manifest.scope], [url, url, url]);

  // Only this folder's files were read, and the page is not able to send anything.
  assert.deepEqual(page.asked.filter(r => !r.startsWith(`GET ${url}`)), []);
  assert.deepEqual(page.problems, []);
  const sent = await page.evaluate(async () => {
    const tries = [() => fetch("https://example.com/"), () => fetch("./"),
      () => new Promise((ok, no) => { const x = new XMLHttpRequest(); x.onload = ok; x.onerror = no; x.open("POST", "./"); x.send("a"); })];
    return Promise.all(tries.map(t => t().then(() => "sent", () => "blocked")));
  });
  assert.deepEqual(sent, ["blocked", "blocked", "blocked"]);
  assert.equal(await page.evaluate(async () => JSON.stringify([{ ...localStorage }, { ...sessionStorage },
    await indexedDB.databases(), document.cookie])), '[{},{},[],""]');

  // NEXUS and LOGOS keep separate service workers and caches.
  const nexus = await page.context().newPage();
  await nexus.goto(`${root}dashboard/`);
  await nexus.evaluate(() => navigator.serviceWorker.ready);
  const scopes = await nexus.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).map(r => r.scope).sort());
  assert.deepEqual(scopes, [`${root}dashboard/`, url]);
  const [nexusCache, oldCache] = await cacheNames(page);
  assert.match(nexusCache, /^ab-dashboard-/);
  assert.match(oldCache, /^logos-demo-/);

  // Offline the demo opens with its records.
  await page.context().setOffline(true);
  await page.reload();
  await page.waitForSelector(".entry");
  await page.context().setOffline(false);

  // A deployment whose page and service worker differ is not kept.
  const next = "20270101-aaaaaaaa";
  change = body => body.replace(/const VERSION = "[^"]+"/, `const VERSION = "${next}"`);
  const update = () => page.evaluate(async () => {
    const r = await navigator.serviceWorker.getRegistration();
    await r.update().catch(() => {});
    const w = r.installing;
    if (w) await new Promise(done => { w.onstatechange = done; });
    return Boolean(r.waiting);
  });
  assert.equal(await update(), false);
  assert.deepEqual(await cacheNames(page), [nexusCache, oldCache]);

  // A complete one waits for the app to close, then replaces only the old LOGOS files.
  change = body => body.replace(/\d{8}-[0-9a-f]{8}/g, next);
  assert.equal(await update(), true);
  await page.reload();
  await page.waitForSelector(".entry");
  assert.notEqual(await page.getAttribute("html", "data-version"), next);
  await page.close();
  let names;
  for (let i = 0; i < 40; i++) {
    names = await cacheNames(nexus);
    if (!names.includes(oldCache)) break;
    await new Promise(done => setTimeout(done, 200));
  }
  assert.deepEqual(names, [nexusCache, `logos-demo-${next}`]);
  const again = await nexus.context().newPage();
  await again.goto(url);
  await again.waitForSelector(".entry");
  assert.equal(await again.getAttribute("html", "data-version"), next);

  await browser.close();
}

main().then(() => console.log("browser checks passed"), error => { console.error(error); process.exitCode = 1; })
  .finally(() => { server.close(); process.exit(); });
