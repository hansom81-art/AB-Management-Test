// Real-browser checks of docs/archive, served under the same path as GitHub Pages.
// Run by tests/test_archive_demo.py. Set SHOTS=<directory> to also save screenshots.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { chromium } = require("playwright");

const DOCS = path.join(__dirname, "..", "docs");
const BASE = "/AB-Management-Test/";
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png",
  ".svg": "image/svg+xml", ".webmanifest": "application/manifest+json" };
const shots = process.env.SHOTS;

const server = http.createServer((request, reply) => {
  let name = decodeURIComponent(request.url.split("?")[0]);
  if (name.endsWith("/")) name += "index.html";
  const file = path.join(DOCS, name.slice(BASE.length));
  if (!name.startsWith(BASE) || !file.startsWith(DOCS) || !fs.existsSync(file)) return reply.writeHead(404).end();
  reply.writeHead(200, { "Content-Type": TYPES[path.extname(file)] });
  reply.end(fs.readFileSync(file));
});

async function main() {
  await new Promise(done => server.listen(0, "127.0.0.1", done));
  const root = `http://localhost:${server.address().port}${BASE}`, url = `${root}archive/`;
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 344, height: 882 }, locale: "ko-KR", deviceScaleFactor: shots ? 2 : 1 });
  await context.route("https://**", route => route.abort());
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const problems = [], asked = [];
  page.on("pageerror", e => problems.push(e.message));
  page.on("console", m => problems.push(m.text()));
  page.on("request", r => asked.push(`${r.method()} ${r.url()}`));

  for (const [name, width, height, colorScheme] of [["folded", 344, 882, "light"], ["wide-phone", 430, 932, "light"], ["unfolded", 690, 829, "light"],
    ["tablet", 960, 829, "light"], ["pc", 1280, 900, "light"], ["dark", 344, 882, "dark"]]) {
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ colorScheme });
    for (const [hash, wait] of [["", ".item"], ["library", "#items .item"], ["yt-WP6g1zump_o", ".moments"]]) {
      await page.goto(`${url}#${hash}`);
      await page.waitForSelector(wait);
      const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      assert.ok(wide <= 0, `${name} ${hash}: ${wide}px too wide`);
      assert.match(await page.textContent("#fake"), /공개 시연판/);
      // Nothing offers to change, add or review records.
      assert.equal(await page.locator("button:visible", { hasText: /삭제|저장|분석|검수|등록|반려|내보내기|넣기/ }).count(), 0);
      assert.equal(await page.locator("textarea, input[type=url], input[type=file]").count(), 0);
      if (shots) await page.screenshot({ path: `${shots}/demo-${name}-${hash || "home"}.png` });
    }
  }

  // Text at twice the size still fits, and the keyboard alone reaches another screen with a visible outline.
  for (const hash of ["", "library", "yt-WP6g1zump_o"]) {
    await page.goto(`${url}#${hash}`);
    await page.waitForSelector(hash.startsWith("yt") ? ".moments" : ".item");
    await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; document.getElementById("install").hidden = false; });
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    assert.ok(wide <= 0, `200% ${hash}: ${wide}px too wide`);
  }
  await page.goto(url);
  await page.reload();
  await page.waitForSelector(".item");
  for (let i = 0; i < 10 && await page.evaluate(() => document.activeElement.textContent) !== "보관함"; i++) await page.keyboard.press("Tab");
  assert.notEqual(await page.evaluate(() => getComputedStyle(document.activeElement).outlineStyle), "none");
  await page.keyboard.press("Enter");
  await page.waitForSelector("#items .item");
  await page.goto(`${url}#yt-WP6g1zump_o`);
  await page.waitForSelector(".moments");

  // The real analysis is shown as turned down by a reviewer who did not open it, and as made without sound.
  const text = await page.textContent("#view");
  assert.match(text, /검수에서 반려/);
  assert.match(text, /원본 미열람/);
  assert.match(text, /음성을 분석하지 않은 결과/);
  await page.goto(`${url}#library`);
  await page.fill("input[type=search]", "seo");
  await page.waitForSelector("#count:has-text('4개 중 1개')");
  await page.goto(`${url}?text=https://youtu.be/AAAAAAAAAAA`);
  await page.waitForSelector(".item");
  assert.equal(page.url(), url);

  // Installable, and apart from NEXUS and LOGOS on the same site.
  await page.evaluate(() => navigator.serviceWorker.ready);
  const cdp = await context.newCDPSession(page);
  const { errors, manifest } = await cdp.send("Page.getAppManifest");
  assert.deepEqual(errors, []);
  assert.deepEqual([manifest.id, manifest.startUrl, manifest.scope], [url, url, url]);
  const { installabilityErrors } = await cdp.send("Page.getInstallabilityErrors");
  assert.deepEqual(installabilityErrors.filter(e => e.errorId !== "in-incognito"), []);
  assert.deepEqual(asked.filter(r => !r.startsWith(`GET ${url}`)), []);
  assert.deepEqual(problems, []);
  assert.equal(await page.evaluate(() => fetch("./").then(() => "sent", () => "blocked")), "blocked");
  const other = await context.newPage();
  for (const app of ["dashboard", "logos"]) {
    await other.goto(`${root}${app}/`);
    await other.evaluate(() => navigator.serviceWorker.ready);
  }
  const names = (await page.evaluate(() => caches.keys())).sort();
  assert.deepEqual(names.map(n => n.replace(/\d{8}-[0-9a-f]{8}$/, "")), ["ab-dashboard-", "logos-demo-", "video-archive-demo-"]);

  await context.setOffline(true);
  await page.reload();
  await page.waitForSelector(".item");
  await browser.close();
}

main().then(() => console.log("browser checks passed"), error => { console.error(error); process.exitCode = 1; })
  .finally(() => { server.close(); process.exit(); });
