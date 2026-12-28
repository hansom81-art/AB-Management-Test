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
  ".svg": "image/svg+xml", ".webmanifest": "application/manifest+json", ".json": "application/json" };
const PICTURE = `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="360"><rect width="480" height="360" fill="#33475b"/>
  <text x="240" y="190" fill="#fff" font-family="sans-serif" font-size="30" text-anchor="middle">YouTube 대표 이미지 자리</text></svg>`;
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
  // YouTube is a stand-in. Nothing else outside this site may be asked for anything.
  await context.route(/^https:/, route => route.request().url().startsWith("https://i.ytimg.com/vi/") ? route.fulfill({ contentType: "image/svg+xml", body: PICTURE })
    : route.request().url().startsWith("https://www.youtube-nocookie.com/embed/") ? route.fulfill({ contentType: "text/html", body: "<p>player</p>" }) : route.abort());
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
      // Nothing offers to analyse, review, or move records in or out.
      assert.equal(await page.locator("button:visible", { hasText: /분석|검수|반려|내보내기|넣기/ }).count(), 0);
      assert.equal(await page.locator("input[type=file]").count(), 0);
      const small = await page.$$eval("button, input, select, textarea, summary, .jump, nav a", all => all
        .filter(b => b.offsetParent && b.getBoundingClientRect().height < 43.5).map(b => b.textContent || b.outerHTML));
      assert.deepEqual(small, [], `${name} ${hash}`);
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
  await page.waitForSelector("#count:has-text('14개 중 1개')");

  // Keeping a video, sorting it and playing it, in this page's memory only.
  await page.setViewportSize({ width: 344, height: 882 });
  await page.goto(`${url}?text=https://youtu.be/AAAAAAAAAAA`);
  await page.waitForSelector("h2:has-text('영상 등록')");
  assert.equal(page.url(), `${url}#add`);
  assert.equal(await page.inputValue("input[type=url]"), "https://youtu.be/AAAAAAAAAAA");
  await page.fill("label:has-text('제목') input", "파이썬으로 만드는 가계부");
  await page.click("text=보관하기");
  await page.waitForSelector("h2:has-text('파이썬으로')");
  assert.match(await page.textContent("#view"), /업무·IT/);
  assert.deepEqual(asked.filter(r => r.includes("AAAAAAAAAAA") && !r.startsWith(`GET ${url}`)), [], "nothing is asked about a visitor's own link before it is played");
  await page.click("text=▶ 재생");
  await page.frameLocator(".player iframe").locator("text=player").waitFor();
  assert.equal(await page.getAttribute("a:has-text('YouTube에서 열기')", "href"), "https://www.youtube.com/watch?v=AAAAAAAAAAA");
  await page.click("text=고치기");
  await page.fill("[list=sections]", "나만의 분류");
  await page.click("text=저장 >> nth=-1");
  await page.waitForSelector(".badge:has-text('나만의 분류')");
  await page.click("#tabs >> text=홈");
  await page.click(".shelf-head:has-text('나만의 분류') button");
  await page.waitForSelector("#count:has-text('15개 중 1개')");
  const kept = await page.evaluate(async () => [{ ...localStorage }, { ...sessionStorage }, await indexedDB.databases()]);
  assert.deepEqual(kept, [{}, {}, []]);
  await page.goto(url);
  await page.reload();
  await page.waitForSelector(".shelf");
  assert.equal(await page.locator("text=나만의 분류").count(), 0);
  // A row goes on to the side on a phone without moving the page, and is one line of a grid on a wide screen.
  const row = page.locator(".shelf").first();
  assert.ok(await row.evaluate(r => r.scrollWidth > r.clientWidth));
  await page.setViewportSize({ width: 1280, height: 900 });
  assert.equal(await row.locator(".item:visible").count(), 4);

  // Installable, and apart from NEXUS and LOGOS on the same site.
  await page.evaluate(() => navigator.serviceWorker.ready);
  const cdp = await context.newCDPSession(page);
  const { errors, manifest } = await cdp.send("Page.getAppManifest");
  assert.deepEqual(errors, []);
  assert.deepEqual([manifest.id, manifest.startUrl, manifest.scope], [url, url, url]);
  const { installabilityErrors } = await cdp.send("Page.getInstallabilityErrors");
  assert.deepEqual(installabilityErrors.filter(e => e.errorId !== "in-incognito"), []);
  assert.deepEqual(asked.filter(r => !r.startsWith(`GET ${url}`) && !/^GET https:\/\/(i\.ytimg\.com\/vi\/WP6g1zump_o\/|www\.youtube-nocookie\.com\/embed\/AAAAAAAAAAA\?)/.test(r)), []);
  assert.deepEqual(problems, []);
  assert.equal(await page.evaluate(() => fetch("./").then(() => "sent", () => "blocked")), "blocked");
  const other = await context.newPage();
  for (const app of ["dashboard", "logos"]) {
    await other.goto(`${root}${app}/`);
    await other.evaluate(() => navigator.serviceWorker.ready);
  }
  const names = (await page.evaluate(() => caches.keys())).sort();
  assert.deepEqual(names.map(n => n.replace(/\d{8}-[0-9a-f]{8}$/, "")), ["ab-dashboard-", "logos-demo-", "video-archive-demo-"]);

  // Without YouTube the picture gives way to the section's name.
  await context.unroute(/^https:/);
  await context.route(/^https:/, route => route.abort());
  await context.setOffline(true);
  await page.reload();
  await page.waitForSelector(".item");
  await page.waitForFunction(() => !document.querySelector(".picture img"));
  await browser.close();
}

main().then(() => console.log("browser checks passed"), error => { console.error(error); process.exitCode = 1; })
  .finally(() => { server.close(); process.exit(); });
