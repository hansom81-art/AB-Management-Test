// 2,000 made-up videos behind the stand-in for Vercel (video_cloud_host.py), on the widths of a folding phone. Run by test_video_paging.py.
const assert = require("node:assert/strict"), { spawn } = require("node:child_process"), { chromium } = require("playwright");

let app;
async function main() {
  app = spawn("python3", ["tests/video_cloud_host.py"], { stdio: ["ignore", "pipe", "inherit"] });
  const url = await new Promise((done, fail) => { app.stdout.once("data", d => done(String(d).trim())); app.once("exit", () => fail(new Error("server did not start"))); });
  const [name, value] = process.env.GATE_COOKIE.split("="), browser = await chromium.launch();
  try {
    const context = await browser.newContext({ locale: "ko-KR", viewport: { width: 344, height: 882 }, serviceWorkers: "block" }), page = await context.newPage();
    page.setDefaultTimeout(30000);
    await context.addCookies([{ name, value, url }]);
    const asked = [], wrong = [];
    page.on("request", r => r.url().includes("/api/") && asked.push(`${r.method()} ${r.url().split("/api/")[1]}`));
    page.on("pageerror", e => wrong.push(String(e)));
    page.on("dialog", d => d.accept());
    const count = text => page.waitForFunction(t => document.getElementById("count")?.textContent === t, text);
    const titles = () => page.$$eval("#items .item strong", all => all.map(x => x.textContent.slice(-4)));
    const named = (from, to) => Array.from({ length: from - to + 1 }, (_, i) => String(from - i).padStart(4, "0"));
    /** The requests made by it. Each one is a read of the whole Blob, and a month has 10,000. */
    const reads = async work => { asked.length = 0; await work(); return [...asked]; };

    // The first screen: one request for a few of each row.
    const home = await reads(async () => { await page.goto(url); await page.waitForSelector(".shelf .item"); });
    assert.equal(home.length, 1);
    assert.deepEqual(await page.$$eval(".shelf", s => [...s[0].querySelectorAll("strong")].map(x => x.textContent.slice(-4))), named(1999, 1988));

    // The list: one request, and one for each turn.
    assert.equal((await reads(async () => { await page.click('#tabs >> text="보관함"'); await count("2000개 중 2000개 · 1~50번째"); })).length, 1);
    assert.deepEqual(await titles(), named(1999, 1950));
    assert.ok(await page.isDisabled('#pager >> text="이전"'));
    const turn = (way, text) => reads(async () => { await page.click(`#pager >> text="${way}"`); await count(text); });
    assert.equal((await turn("다음", "2000개 중 2000개 · 51~100번째")).length, 1);
    assert.deepEqual(await titles(), named(1949, 1900));
    await page.waitForFunction(() => scrollY === 0 && document.activeElement.id === "count");

    for (const width of [344, 673, 884]) { // Folded, and the inner screen either way.
      await page.setViewportSize({ width, height: 882 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `wider than the screen at ${width}`);
      await page.evaluate(() => document.getElementById("pager").scrollIntoView({ block: "center" }));
      for (const button of await page.$$("#pager button")) {
        const box = await button.boundingBox();
        const free = await button.evaluate(b => { const r = b.getBoundingClientRect(); return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === b; });
        assert.ok(box.height >= 44 && box.x >= 0 && box.x + box.width <= width && free, `button at ${width}: ${JSON.stringify(box)} ${free}`);
      }
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/pager-${width}.png` });
    }

    // Into a video and back: the same page of the list, with one request. The video is the one by which the next page is
    // known, it is deleted, and another device adds one meanwhile: nothing is skipped or shown twice.
    await page.click("#items .item >> nth=49");
    await page.waitForSelector('button:text("삭제")');
    await page.evaluate(() => fetch("api/videos", { method: "POST", headers: { "X-Archive": "1" },
      body: JSON.stringify({ url: "https://www.youtube.com/watch?v=SYNTH-newer", title: "새것" }) }));
    const back = await reads(async () => { await page.click('button:text("삭제")'); await count("2000개 중 2000개 · 52~101번째"); });
    assert.equal(back.filter(x => x.startsWith("GET")).length, 1);
    assert.deepEqual(await titles(), [...named(1949, 1901), "1899"]);
    await turn("다음", "2000개 중 2000개 · 102~151번째");
    assert.deepEqual(await titles(), named(1898, 1849));
    await turn("이전", "2000개 중 2000개 · 52~101번째");
    await turn("이전", "2000개 중 2000개 · 1~50번째");
    assert.equal((await titles())[0], "새것");

    // A failed turn keeps the page and can be tried again. A double tap turns once.
    await page.route("**/api/videos?*", r => r.abort());
    await page.click('#pager >> text="다음"');
    await page.waitForSelector("#notice:not([hidden])");
    assert.equal((await titles())[0], "새것");
    await page.unroute("**/api/videos?*");
    const twice = await reads(async () => { await page.dblclick('#pager >> text="다음"'); await count("2000개 중 2000개 · 51~100번째"); });
    assert.equal(twice.length, 1);

    // Another filter starts from the top; typing a word asks once.
    await page.selectOption('label:has-text("태그") select', "묶음3");
    await count("2000개 중 50개");
    assert.ok(await page.isHidden("#pager"));
    await page.selectOption('label:has-text("태그") select', "");
    await count("2000개 중 2000개 · 1~50번째");
    const typed = await reads(async () => { await page.type('input[type="search"]', "SYNTH0005", { delay: 20 }); await count("2000개 중 100개 · 1~50번째"); });
    assert.equal(typed.length, 1);
    await turn("다음", "2000개 중 100개 · 51~100번째");
    assert.ok(await page.isDisabled('#pager >> text="다음"'));
    await page.fill('input[type="search"]', "없는말");
    await count("2000개 중 0개");
    assert.deepEqual(await titles(), []);

    // All of it in one file is more than a function may answer. The owner is told, and no file that lacks something is saved.
    await page.click('#tabs >> text="등록"');
    await page.click('button:text("전체 내보내기 (JSON)")');
    await page.waitForFunction(() => document.getElementById("notice").textContent.includes("한 번에 받을 수 있는 크기를 넘었습니다"));
    assert.deepEqual(wrong, []);
  } finally { await browser.close(); }
}

main().then(() => 0, error => { console.error(error); return 1; }).then(code => { app?.kill(); process.exit(code); });
