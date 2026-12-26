// Real-browser checks of docs/workspace, served under the same path as GitHub Pages.
// Run by tests/test_workspace.py. SHOTS=<directory> also saves screenshots. SITE=<url> checks a deployed copy instead.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { chromium } = require("playwright");

const DOCS = path.join(__dirname, "..", "docs");
const BASE = "/AB-Management-Test/";
const AREAS = { work: "업무 현황", projects: "프로젝트", lab: "AI Lab", library: "자료실" };
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png",
  ".webmanifest": "application/manifest+json" };
const APPROVED = JSON.parse(fs.readFileSync(path.join(__dirname, "../design/approved.json")));
const SUBTITLE = APPROVED.find(i => i.project === "ab-workspace" && i.asset === "home-subtitle" && i.state === "approved").value;
const shots = process.env.SHOTS, site = process.env.SITE;
let change = body => body; // lets a check pretend that another version was deployed

const server = http.createServer((request, reply) => {
  let name = decodeURIComponent(request.url.split("?")[0]);
  if (name.endsWith("/")) name += "index.html";
  const file = path.join(DOCS, name.slice(BASE.length));
  if (!name.startsWith(BASE) || !file.startsWith(DOCS) || !fs.existsSync(file)) return reply.writeHead(404).end();
  const body = fs.readFileSync(file);
  reply.writeHead(200, { "Content-Type": TYPES[path.extname(file)], "Cache-Control": "max-age=600" });
  reply.end(name.includes("/workspace/") && /\.(html|js)$/.test(name) ? change(String(body)) : body);
});

async function open(browser, url, options = {}) {
  const context = await browser.newContext({ viewport: { width: 344, height: 882 }, locale: "ko-KR", ...options });
  if (!site) await context.route("https://**", route => route.abort()); // NEXUS would ask GitHub
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.problems = [];
  page.asked = [];
  page.on("pageerror", e => page.problems.push(e.message));
  page.on("console", m => page.problems.push(m.text()));
  context.on("request", r => page.asked.push(`${r.method()} ${r.url()}`));
  await page.goto(url);
  await page.waitForSelector(".cards .item");
  return page;
}
const cacheNames = page => page.evaluate(async () => (await caches.keys()).sort());

async function fits(page, name) {
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  assert.ok(wide <= 0, `${name}: ${wide}px too wide`);
  const small = await page.$$eval("button, a, summary", all => all.filter(b => b.offsetParent || b.closest(".tabs"))
    .filter(b => !b.hidden && (b.getBoundingClientRect().height < 44 || b.getBoundingClientRect().width < 44)).map(b => b.textContent));
  assert.deepEqual(small, [], name);
  const cut = await page.$$eval(".tabs a, .item, summary", all => all.filter(b => b.scrollWidth > b.clientWidth + 1).map(b => b.textContent));
  assert.deepEqual(cut, [], `${name}: text sticks out`);
}

async function main() {
  await new Promise(done => server.listen(0, "127.0.0.1", done));
  const root = site ? new URL("../", site).href : `http://localhost:${server.address().port}${BASE}`;
  const url = `${root}workspace/`;
  const browser = await chromium.launch();

  for (const [name, width, height, extra] of [["344", 344, 882], ["430", 430, 932], ["690", 690, 829], ["960", 960, 800],
    ["1280", 1280, 800], ["dark", 344, 882, { colorScheme: "dark" }], ["large", 344, 882]]) {
    const page = await open(browser, url, { viewport: { width, height }, deviceScaleFactor: shots ? 2 : 1, ...extra });
    if (name === "large") await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
    if (name === "large") assert.equal(await page.evaluate(() => getComputedStyle(document.body).fontSize), "32px");
    page.problems.length = 0;
    await fits(page, `${name} home`);
    assert.equal(await page.textContent("h2.title"), "함께 만드는 더 나은 업무.");
    assert.equal(await page.textContent(".eyebrow"), SUBTITLE);
    const boxes = await page.$$eval(".cards .item", all => all.map(b => { const r = b.getBoundingClientRect(); return [Math.round(r.x), Math.round(r.y)]; }));
    assert.equal(new Set(boxes.map(b => b[0])).size, 2, `${name}: two columns`);
    assert.equal(new Set(boxes.map(b => b[1])).size, 2, `${name}: two rows`);
    const logo = await page.$eval(".brand img", i => [i.naturalWidth, i.naturalHeight, i.width, i.height]);
    assert.deepEqual(logo, [192, 192, 44, 44]);
    if (shots) await page.screenshot({ path: `${shots}/${name}-home.png` });
    for (const [id, title] of Object.entries(AREAS)) {
      await page.goto(`${url}#home`);
      await page.click(`.cards a[href="#${id}"]`);
      await page.waitForFunction(t => document.querySelector("h2.title").textContent === t, title);
      assert.equal(await page.textContent(".tabs [aria-current]"), title);
      for (const s of await page.$$("summary")) await s.click();
      await fits(page, `${name} ${id}`);
      if (shots) await page.screenshot({ path: `${shots}/${name}-${id}.png` });
      assert.equal(await page.locator("input, textarea, form, [contenteditable]").count(), 0);
      assert.match(await page.textContent("footer"), /지어낸 예시/);
      if (width < 900) { // the tabs never cover the last button
        await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
        const [last, tabs] = [await page.locator("#sample").boundingBox(), await page.locator(".tabs").boundingBox()];
        assert.ok(last.y + last.height <= tabs.y, `${name} ${id}: covered`);
      }
    }
    assert.deepEqual(page.problems, [], name);
    await page.context().close();
  }

  // Tabs, the back button, the keyboard and the empty state.
  const page = await open(browser, url);
  await page.click(".tabs a[href='#lab']");
  await page.click(".tabs a[href='#work']");
  await page.goBack();
  await page.waitForFunction(() => document.querySelector("h2.title").textContent === "AI Lab");
  await page.focus("summary");
  await page.keyboard.press("Enter");
  assert.equal(await page.locator("details[open]").count(), 1);
  await page.click("#sample");
  assert.match(await page.textContent(".empty"), /승인된 사례가 없습니다/);
  assert.equal(await page.locator("details").count(), 0);
  await fits(page, "empty");
  await page.click("#sample");
  assert.equal(await page.locator("details").count(), 1);

  // Records from the work journal: what comes next, and what a person still has to check.
  await page.click(".tabs a[href='#work']");
  await page.waitForSelector(".plans");
  assert.match(await page.textContent(".plans"), /급수펌프 점검2026\. 3\. 9\. · 확인 필요.*날짜 미확정/);
  await page.click("summary:has-text('급수펌프')");
  assert.match(await page.textContent("details[open]"), /확인할 것: 예정일 상충.*출처: 업무일지/);
  await page.click(".tabs a[href='#projects']");
  await page.waitForFunction(() => document.querySelector("h2.title").textContent === "프로젝트");
  assert.equal(await page.locator(".plans").count(), 0);
  await page.evaluate(() => navigator.serviceWorker.ready);

  // Installable, and an app of its own.
  const cdp = await page.context().newCDPSession(page);
  const { errors, manifest } = await cdp.send("Page.getAppManifest");
  assert.deepEqual(errors, []);
  const { installabilityErrors } = await cdp.send("Page.getInstallabilityErrors");
  assert.deepEqual(installabilityErrors.filter(e => e.errorId !== "in-incognito"), []);
  assert.deepEqual([manifest.id, manifest.startUrl, manifest.scope], [url, url, url]);

  // Only this folder was read, nothing can be sent, nothing is kept in the browser.
  assert.deepEqual(page.asked.filter(r => !r.startsWith(`GET ${url}`)), []);
  assert.deepEqual(page.problems, []);
  assert.deepEqual(await page.evaluate(() => Promise.all(["https://example.com/", "./", "../dashboard/"]
    .map(u => fetch(u).then(() => "sent", () => "blocked")))), ["blocked", "blocked", "blocked"]);
  assert.equal(await page.evaluate(async () => JSON.stringify([{ ...localStorage }, { ...sessionStorage },
    await indexedDB.databases(), document.cookie])), '[{},{},[],""]');

  // Offline, every area opens.
  await page.context().setOffline(true);
  await page.goto(url);
  await page.reload();
  for (const [id, title] of Object.entries(AREAS)) {
    await page.click(`.tabs a[href='#${id}']`);
    await page.waitForFunction(t => document.querySelector("h2.title").textContent === t, title);
  }
  await page.context().setOffline(false);
  if (site) return browser.close();

  // NEXUS on the same site keeps its own worker and cache.
  const nexus = await page.context().newPage();
  await nexus.goto(`${root}dashboard/`);
  await nexus.evaluate(() => navigator.serviceWorker.ready);
  const scopes = await nexus.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).map(r => r.scope).sort());
  assert.deepEqual(scopes, [`${root}dashboard/`, url]);
  const [nexusCache, oldCache] = await cacheNames(page);
  assert.match(nexusCache, /^ab-dashboard-/);
  assert.match(oldCache, /^ab-workspace-/);

  // A half-finished deployment is not kept. A complete one starts after the app is closed.
  const next = "20270101-aaaaaaaa";
  const update = () => page.evaluate(async () => {
    const r = await navigator.serviceWorker.getRegistration();
    await r.update().catch(() => {});
    const w = r.installing;
    if (w) await new Promise(done => { w.onstatechange = done; });
    return Boolean(r.waiting);
  });
  change = body => body.replace(/const VERSION = "[^"]+"/, `const VERSION = "${next}"`);
  assert.equal(await update(), false);
  assert.deepEqual(await cacheNames(page), [nexusCache, oldCache]);
  change = body => body.replace(/\d{8}-[0-9a-f]{8}/g, next);
  assert.equal(await update(), true);
  await page.close();
  let names;
  for (let i = 0; i < 40; i++) {
    names = await cacheNames(nexus);
    if (!names.includes(oldCache)) break;
    await new Promise(done => setTimeout(done, 200));
  }
  assert.deepEqual(names, [nexusCache, `ab-workspace-${next}`]);
  const again = await nexus.context().newPage();
  await again.goto(url);
  await again.waitForSelector(".cards .item");
  assert.equal(await again.getAttribute("html", "data-version"), next);
  await browser.close();
}

main().then(() => console.log("browser checks passed"), error => { console.error(error); process.exitCode = 1; })
  .finally(() => { server.close(); process.exit(); });
