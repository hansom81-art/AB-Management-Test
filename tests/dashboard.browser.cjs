// Real-browser checks, run by tests/test_dashboard.py where Playwright is installed.
// Set SHOTS=<directory> to also save screenshots.
// Set OLD=<directory> to an earlier docs/dashboard to test the update from that release.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { chromium } = require("playwright");

const APP = path.join(__dirname, "../docs/dashboard");
const VERSION = /\d{8}-[0-9a-f]{8}/g;
const LIGHT = "rgb(245, 245, 247)", DARK = "rgb(0, 0, 0)";
const NEXT = "20991231-ffffffff";
const TABS = ["active", "done", "decide", "verify", "trouble", "past"];
const { SHOTS: shots, OLD: old } = process.env;
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png",
  ".json": "application/json", ".svg": "image/svg+xml", ".webmanifest": "application/manifest+json" };

/** `site.root` and `site.change` stand in for a deployment. */
function serve(site) {
  const server = http.createServer((request, reply) => {
    let name = request.url.split("?")[0].replace(/^\/repo\/dashboard\//, "");
    if (!name) name = "index.html";
    // Published next to the app (#184). Only the check that is about it gets it.
    if (request.url === "/repo/status/nexus.json" && site.status) return reply.writeHead(200, { "content-type": "application/json" }).end(site.status);
    // The other apps are published next to it too (#245). The status file is not: each check decides about it.
    const own = request.url.startsWith("/repo/dashboard/"), other = /^\/repo\/((?:install|workspace|archive|life-solver|logos)\/[^?]*)/.exec(request.url)?.[1];
    const file = own ? path.join(site.root, name) : path.join(APP, "..", (other ?? "").replace(/\/$/, "/index.html"));
    if ((own || other) && fs.existsSync(file)) {
      if (other) name = path.basename(file);
      let body = fs.readFileSync(file);
      if (own && /html|js/.test(path.extname(name))) body = site.change(name, String(body));
      // GitHub Pages also lets browsers keep files for ten minutes.
      reply.writeHead(200, { "content-type": TYPES[path.extname(name)], "cache-control": "max-age=600" });
      reply.end(body);
    } else { reply.writeHead(404); reply.end(); }
  });
  return new Promise(done => server.listen(0, () =>
    done({ server, url: `http://localhost:${server.address().port}/repo/dashboard/` })));
}

const version = page => page.getAttribute('meta[name="version"]', "content");
const headers = extra => ({ "access-control-allow-origin": "*",
  "access-control-expose-headers": "X-RateLimit-Remaining, X-RateLimit-Limit, X-RateLimit-Reset, Link", ...extra });

/** No read is under way. */
const settled = page => page.waitForFunction(() => !document.querySelector("#checked").textContent.includes("조회 중"));
/**
 * Lets time pass on the clock of the page, but never past a reply. A mocked clock also ends the app's own limits (10 seconds for
 * the shared file, 20 for the API) while the reply needs real time, and a fixed pause is too short on a busy machine (#331).
 */
async function pass(page, time) {
  for (let left = time; left > 0; left -= 9e3) {
    await settled(page);
    await page.clock.runFor(Math.min(left, 9e3));
  }
  await settled(page);
}
const slowly = () => new Promise(done => setTimeout(done, 200)); // a reply on a busy machine

async function main() {
  const site = { root: APP, change: (_, body) => body };
  const { server, url } = await serve(site);
  const browser = await chromium.launch();
  // The published status file is real and changes by itself. No test may read it; a test that needs one adds its own route, which wins.
  const newContext = browser.newContext.bind(browser);
  browser.newContext = async options => {
    const context = await newContext(options);
    await context.route("https://raw.githubusercontent.com/**", route => route.fulfill({ status: 404, headers: { "Access-Control-Allow-Origin": "*" }, body: "" }));
    return context;
  };
  try {
    // Every tab at each size. A phone in dark mode still starts light.
    for (const [name, width, height, extra] of [["folded", 344, 882], ["unfolded", 690, 829], ["pc", 1280, 800],
      ["wide-folded", 430, 932], ["wide-unfolded", 960, 829], ["night-phone", 344, 882, { colorScheme: "dark" }]]) {
      const context = await browser.newContext({ viewport: { width, height }, locale: "ko-KR",
        deviceScaleFactor: shots ? 2 : 1, ...extra });
      const page = await context.newPage(), problems = [];
      page.on("pageerror", e => problems.push(e.message));
      page.on("console", m => problems.push(m.text()));
      await page.goto(`${url}?demo=1`);
      await page.waitForSelector(".card");
      assert.equal(await page.evaluate(() => getComputedStyle(document.body).backgroundColor), "rgba(0, 0, 0, 0)");
      assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor), LIGHT);
      // The approved first screen (#134, #188): greeting, four equal cards (above the map since #199), the flow map, then the projects.
      assert.deepEqual(await page.locator("header h1, #hello > *, #list-title").allTextContents(),
        ["NEXUS", "YOUR AI WORKSPACE", "모든 업무를 한곳에서.", "AI 협업 현황을 확인하세요.", "진행 중인 프로젝트"]);
      const boxes = await page.$$eval("nav button", all => all.map(b => b.getBoundingClientRect()).map(b => [b.x, b.y, b.width, b.height].map(Math.round)));
      assert.equal(new Set(boxes.map(b => b.slice(2).join())).size, 1, `${name}: ${JSON.stringify(boxes)}`);
      assert.equal(new Set(boxes.map(b => b[0])).size, width < 900 ? 2 : 4);
      await page.waitForSelector("#apps-count:not([hidden])"); // new apps only, not the work that waits for the user (#245)
      assert.equal(await page.textContent("#apps-count"), String(JSON.parse(fs.readFileSync(path.join(APP, "../install/projects.json"))).projects.filter(p => p.kind === "pwa").length));
      const banner = await page.locator("#demo").boundingBox(); // the real page does not have it
      const [centre, tabs, list] = await Promise.all(["#overview", "#tabs", "#cards"].map(s => page.locator(s).boundingBox()));
      assert.ok(tabs.y + tabs.height - banner.height - 8 < height * .65, `${name}: all four numbers are on the first screen (${tabs.y + tabs.height})`);
      assert.ok(tabs.y + tabs.height < centre.y && centre.y + centre.height < list.y, `${name}: the numbers are above the map, the list below it`);
      assert.ok(centre.y - banner.height - 8 < height * .75, `${name}: the map begins on the first screen (${centre.y})`);
      for (const tab of TABS) {
        await page.click(`#tab-${tab}`);
        const title = await page.locator("#list-title").boundingBox();
        assert.ok(title.y >= -1 && title.y < height, `${name} ${tab}: the chosen list is on the screen (${title.y})`);
        const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
        assert.ok(wide <= 0, `${name} ${tab}: ${wide}px too wide`);
        const small = await page.$$eval("button, a, summary", all => all.filter(b => b.offsetParent
          && (b.getBoundingClientRect().height < 44 || b.getBoundingClientRect().width < 44)).map(b => b.textContent));
        assert.deepEqual(small, [], `${name} ${tab}`);
        if (shots) await page.screenshot({ path: `${shots}/${name}-${tab}.png` });
        // Every card opens, finished ones too, and offers the message and both AIs.
        await page.locator(".card summary").first().click();
        const card = page.locator(".card").first();
        await card.locator("textarea").waitFor({ state: "attached" });
        assert.equal(await card.locator("textarea").isVisible(), false); // folded until asked for
        for (const f of await card.locator(".fold > summary").all()) await f.click();
        await card.locator("textarea").waitFor();
        // One filled button at most, chosen by the state (#366). The other AI is there for who looks for it.
        const main = await card.locator(".act .main").allTextContents(), other = await card.locator("[id^=pick-send]").allTextContents();
        assert.deepEqual([main, other], { active: [[], ["복사하고 GPT 열기", "복사하고 Claude 열기"]], done: [[], []], decide: [["바로 조치하기"], ["복사하고 GPT 열기", "복사하고 Claude 열기"]],
          verify: [[], ["복사하고 GPT 열기", "복사하고 Claude 열기"]], trouble: [[], ["복사하고 GPT 열기", "복사하고 Claude 열기"]], past: [[], []] }[tab], `${name} ${tab}`);
        assert.deepEqual(await card.locator("h3").allTextContents().then(all => all.filter(t => /^(GPT|Claude)$/.test(t))), ["GPT", "Claude"]);
        assert.match(await card.textContent(), /메시지 복사GPT 열기Claude (세션 )?열기/);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name} ${tab} opened`);
        const low = await card.locator("button, a").evaluateAll(all => all.filter(b => b.offsetParent
          && b.getBoundingClientRect().height < 43.5).map(b => b.textContent));
        assert.deepEqual(low, [], `${name} ${tab} opened`);
      }
      assert.deepEqual(await page.locator("nav span:not(.tile)").allTextContents(), ["진행 중", "완료", "조치 필요", "검증 중"]);
      // The way of the work (#181, #188): every stop is readable, and the two ways part after GPT and join before the check.
      const parts = await page.$$eval("#overview-way > li", all => Object.fromEntries(all.map(li => {
        const { x, y, width, height } = li.getBoundingClientRect(), words = [...li.querySelectorAll(":scope > button > *")];
        return [li.className.split(" ")[0].slice(4), { x, y, right: x + width, end: y + height, middle: x + width / 2, centre: y + height / 2, text: words.map(c => c.textContent).join("|"),
          small: Math.min(...words.map(c => parseFloat(getComputedStyle(c).fontSize))), color: getComputedStyle(li).borderTopColor }];
      })));
      assert.deepEqual(Object.values(parts).map(p => p.text), ["사용자|지시 · 결정", "GPT|총괄 관리자|판단 · 지휘", "Claude|기술자|개발 · 설치 · 수리",
        "Gemini|정보 조사원|직접 배정은 계획", "GPT 검수|자동 검증 뒤 결과 대조", "완료|3건"]);
      const { user, gpt, claude, gemini, check, done } = parts, across = width >= 900;
      const [from, to, mid, side] = across ? ["x", "right", "centre", "y"] : ["y", "end", "middle", "x"];
      assert.ok(user[to] < gpt[from] && gpt[to] < claude[from] && claude[to] < check[from] && check[to] < done[from], `${name}: in the order of the way`);
      assert.ok(claude[from] === gemini[from] && Math.abs(claude[to] - gemini[to]) < 1 && claude[side] < gemini[side], `${name}: next to each other`);
      for (const p of [user, check, done, { [mid]: (claude[mid] + gemini[mid]) / 2 }]) assert.ok(Math.abs(p[mid] - gpt[mid]) < 1, name);
      assert.ok(Object.values(parts).every(p => p.small >= 13));
      assert.ok(Object.values(parts).every(p => p.color === "rgb(134, 134, 139)"), `${name}: no box has a colour of its own (#210)`);
      const tinted = await page.$$eval("#overview-way > li", all => all.flatMap(li => [getComputedStyle(li).borderTopColor, ...["::before", "::after"].map(w => getComputedStyle(li, w).borderTopColor),
        ...[...li.querySelectorAll(":scope > button > *")].map(w => getComputedStyle(w).color)]).filter(c => { const v = c.match(/\d+/g).map(Number); return Math.max(...v.slice(0, 3)) - Math.min(...v.slice(0, 3)) > 8; }));
      assert.deepEqual(tinted, [], `${name}: boxes, titles and lines are grey (#210)`);
      // Every line really touches the boxes: a border drawn outside a box starts at one and ends at the next.
      const lines = await page.$$eval("#overview-way > li", all => all.flatMap(li => ["::before", "::after"].map(which => {
        const s = getComputedStyle(li, which), b = li.getBoundingClientRect();
        if (s.content === "none") return null;
        const x = b.x + 2 + parseFloat(s.left), w = parseFloat(s.width), y = b.y + 2 + parseFloat(s.top), h = parseFloat(s.height);
        return { of: li.className.split(" ")[0].slice(4) + which, x, right: x + w, y, end: y + h, way: [s.borderTopStyle] };
      }).filter(Boolean)));
      const line = of => lines.find(l => l.of === of), near = (a, b, what) => assert.ok(Math.abs(a - b) <= 1.5, `${name} ${what}: ${a} ${b}`);
      assert.equal(lines.length, 8);
      near(line("gpt::before")[from], user[to], "user to GPT"); near(line("gpt::before")[to], gpt[from], "user to GPT");
      near(line("done::before")[from], check[to], "check to done"); near(line("done::before")[to], done[from], "check to done");
      for (const [k, box] of [["claude", claude], ["gemini", gemini]]) {
        near(line("gpt::after")[to], line(`${k}::before`)[from], "parts"); near(line(`${k}::before`)[to], box[from], "reaches the box");
        near(line(`${k}::after`)[from], box[to], "leaves the box"); near(line(`${k}::after`)[to], line("check::before")[from], "joins");
      }
      const [low, high] = across ? ["end", "y"] : ["right", "x"];
      for (const end of ["before", "after"]) assert.ok(Math.abs(line(`claude::${end}`)[low] - line(`gemini::${end}`)[high]) <= (across ? 5 : 1.5), `${name}: meet in the middle`);
      // Solid only where records prove it. What cannot be seen, and what is only planned, looks different.
      assert.deepEqual(lines.map(l => [l.of, ...l.way].join(" ")), ["gpt::before dashed", "gpt::after solid", "claude::before solid", "claude::after solid",
        "gemini::before dotted", "gemini::after dotted", "check::before solid", "done::before dashed"]);
      // Every open piece of work stands where its next step is, the stuck ones first.
      assert.deepEqual(await page.$$eval("#legend li", all => all.map(l => [l.textContent, getComputedStyle(l.firstChild).backgroundColor])), [["완료", "rgb(52, 199, 89)"],
        ["진행 중", "rgb(10, 132, 255)"], ["조치 필요", "rgb(255, 59, 48)"], ["점검 중", "rgb(255, 214, 10)"], ["대기", "rgb(142, 142, 147)"]]);
      const under = await page.evaluate(() => ["overview-note", "legend", "overview-way"].map(id => document.getElementById(id).getBoundingClientRect().y));
      assert.ok(under[0] < under[1] && under[1] < under[2], `${name}: the legend is right under the note`);
      // The whole button of a piece of work is its state, with its own sign (#210).
      const PAINT = { act: ["rgb(255, 59, 48)", "alert"], check: ["rgb(255, 214, 10)", "shield"], run: ["rgb(10, 132, 255)", "play"], wait: ["rgb(142, 142, 147)", "clock"] };
      const chips = await page.$$eval(".chip[id^=chip-]", all => all.map(c => [c.id, c.className.match(/k-(\w+)/)[1], getComputedStyle(c).backgroundColor, c.querySelector("use").getAttribute("href").slice(3), getComputedStyle(c).color]));
      for (const [id, kind, back, sign, ink] of chips) assert.deepEqual([back, sign, ink], [...PAINT[kind], "rgb(0, 0, 0)"], `${name} ${id}`);
      assert.deepEqual(Object.fromEntries(chips.map(c => [c[0].slice(5), c[1]])), { 907: "act", 908: "act", 921: "check", 916: "check", 917: "check", 906: "check", 901: "wait", 905: "wait", 924: "check" });
      // The rest is behind "+2", so the rule for running and finished work is read from a button that gets their class.
      assert.deepEqual(await page.$eval("#chip-901", c => { const old = c.className, seen = ["run", "done"].map(k => { c.className = `chip k-${k}`; return getComputedStyle(c).backgroundColor; });
        c.className = old; return seen; }), ["rgb(10, 132, 255)", "rgb(52, 199, 89)"]);
      assert.deepEqual(await page.$$eval("nav button", all => all.map(b => { b.setAttribute("aria-pressed", "true"); return getComputedStyle(b.querySelector(".tile")).color; })),
        ["rgb(255, 255, 255)", "rgb(29, 29, 31)", "rgb(255, 255, 255)", "rgb(29, 29, 31)"], `${name}: a chosen card keeps its sign`);
      await page.click("#tab-past"); // draws the cards again
      assert.deepEqual(await page.$$eval(".chips", all => all.map(c => c.textContent)), ["#907#908", "#921#916#917+3", "#906#901#905+2", "", "#924"]);
      await page.click("#chip-921");
      assert.match(await page.innerText("#where"), /답하지 않음[^]*정체 · GPT 답변 없음[^]*멈춘 이유\s*무료 등급 확인 필요[^]*복사하고 GPT 열기[^]*질문 답변 · ChatGPT에서 전송 한 번/);
      assert.doesNotMatch(await page.innerText("#where"), /위치|담당|\?/);
      assert.deepEqual(await page.$$eval("#overview-way > li.here", all => all.map(l => l.className)), ["who-gpt here"]);
      const panel = await page.locator("#where").boundingBox();
      assert.ok(panel.y >= 0 && panel.y + panel.height <= height + 1, `${name}: the answer is on the screen`);
      if (shots) await page.screenshot({ path: `${shots}/${name}-overview.png` });
      await page.click("#where-more");
      await page.click("#where-flow"); // its nine steps
      assert.equal(await page.inputValue("#map-task"), "921");
      await page.click("#map-close");
      await page.click("#rest-gpt"); // the rest of that stop, then one of them, then its card
      assert.equal(await page.locator("#where li").count(), 6);
      await page.click("#row-923");
      await page.click("#where-more");
      await page.click("#where-card");
      await page.waitForSelector("#tab-trouble[aria-pressed=true]");
      assert.equal(await page.evaluate(() => document.activeElement.id), "more-923");
      await page.click("#at-gemini");
      assert.match(await page.textContent("#where"), /직접 맡는 길은 아직 없습니다\(계획\).*업무가 없습니다/);
      await page.click("#at-gemini"); // the same press closes it
      assert.ok(await page.isHidden("#where"));
      await page.click("#at-done");
      assert.equal(await page.locator("#where li").count(), 3);
      await page.click("#where-close");
      assert.equal(await page.evaluate(() => document.activeElement.id), "at-done");
      const shown = [];
      for (const tab of TABS) {
        await page.click(`#tab-${tab}`);
        shown.push(await page.locator(".card").count());
      }
      assert.deepEqual(shown, [3, 3, 2, 1, 8, 2], "every card is in exactly one place");
      await page.click("#tab-trouble");
      const parallel = page.locator(".card:has(#more-923)");
      if (!await parallel.locator("textarea").count()) await page.click("#more-923");
      assert.match(await parallel.textContent(), /GPT → Claude 실행 중 · 수신 확인 · 수신 대기Claude → GPT 수신 확인/);
      if (shots) await parallel.screenshot({ path: `${shots}/${name}-detail.png` });
      assert.deepEqual(problems, [], name);
      await context.close();
    }

    // The first screen, the chosen theme, enlarged text and the keyboard.
    {
      const context = await browser.newContext({ viewport: { width: 344, height: 882 }, locale: "ko-KR" });
      const page = await context.newPage();
      page.setDefaultTimeout(10000);
      const back = () => page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor);
      await page.goto(`${url}?demo=1`);
      await page.waitForSelector(".card");
      assert.match(await page.textContent("#checked"), /^연결됨 · .*기준/);
      await page.waitForSelector("#apps-count:not([hidden])");
      // Only a project with evidence of its stages has a bar; the one without new steps has none.
      assert.deepEqual(await page.locator("progress").evaluateAll(all => all.map(p => [p.closest("summary").id, p.value, p.max])), [["more-904", 3, 6]]);
      // Keyboard only: the bell opens the new apps, and Escape leads back to it.
      await page.keyboard.press("Tab");
      assert.equal(await page.evaluate(() => document.activeElement.id), "open-apps");
      assert.equal(await page.evaluate(() => getComputedStyle(document.activeElement).outlineStyle), "solid");
      assert.equal(await page.getAttribute("#open-apps", "aria-label"), "앱 설치 센터 · 새 앱 5개");
      await page.keyboard.press("Enter");
      await page.waitForSelector("#apps[open] #apps-note:has-text('새로 설치할 수 있는 앱')");
      await page.keyboard.press("Escape");
      assert.equal(await page.evaluate(() => document.activeElement.id), "open-apps");
      assert.ok(await page.isHidden("#apps-count")); // seen
      // What the user has to do is behind its card (#134).
      await page.focus("#tab-decide");
      await page.keyboard.press("Enter");
      await page.focus("#more-907");
      await page.keyboard.press("Enter");
      await page.waitForSelector("#tab-decide[aria-pressed=true]");
      await page.waitForSelector("#words-907", { state: "attached" });
      assert.equal(await page.evaluate(() => document.activeElement.id), "more-907");
      // Dark is kept for the next start and is there before the page is drawn.
      await page.click("#open-settings");
      await page.click("#theme-dark");
      if (shots) await page.screenshot({ path: `${shots}/settings-dark.png` });
      assert.equal(await back(), DARK);
      await page.reload();
      assert.equal(await back(), DARK);
      assert.equal(await page.getAttribute('meta[name="theme-color"]', "content"), "#000000");
      await page.waitForSelector("#theme-dark[aria-pressed=true]", { state: "attached" });
      if (shots) await page.screenshot({ path: `${shots}/dark.png` });
      await page.click("#open-settings");
      await page.click("#theme-light");
      assert.equal(await back(), LIGHT);
      await page.locator("#settings form button").click();
      // Text at 200%, and the 320px that a 400% zoom leaves on a PC.
      for (const [width, size] of [[344, "200%"], [320, "100%"]]) {
        await page.setViewportSize({ width, height: 882 });
        await page.evaluate(s => { document.documentElement.style.fontSize = s; }, size);
        for (const tab of TABS) {
          await page.click(`#tab-${tab}`);
          if (tab === "active") await page.click("#chip-907"); // its panel is measured with every list
          const over = await page.evaluate(() => [document.documentElement.scrollWidth - innerWidth,
            ...[...document.querySelectorAll("nav button, .card, #hello, #overview, #overview li > *, #where, #where > *")].filter(b => b.scrollWidth > b.clientWidth + 1).map(b => b.id || b.className)]);
          assert.deepEqual([Math.max(0, over[0]), ...over.slice(1)], [0], `${width}px ${size} ${tab}`);
        }
        if (shots) await page.screenshot({ path: `${shots}/text-${width}.png` });
        await page.click("#chip-907");
      }
      await context.close();
    }

    // The limit is already used up at the very first start: nothing is claimed, not even that nothing is going on (#153).
    {
      const context = await browser.newContext({ viewport: { width: 344, height: 882 }, locale: "ko-KR" });
      let asked = 0;
      await context.route("https://api.github.com/**", route => { if (!route.request().url().endsWith("/rate_limit")) asked += 1; return route.fulfill({ status: 403, body: "{}",
        headers: headers({ "x-ratelimit-limit": "60", "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(Math.ceil(Date.now() / 1000) + 1800) }) }); });
      const page = await context.newPage();
      await page.goto(url);
      await page.waitForSelector("#problem:has-text('조회 한도 도달')");
      assert.equal(await page.textContent("#flow-line"), "아직 확인하지 못함");
      const before = asked;
      await page.click("#open-map");
      await page.waitForSelector("#node-nexus");
      assert.equal(await page.locator("#map-canvas .s-ok, #map-canvas .s-bad, #map-canvas .s-building").count(), 0);
      await page.waitForTimeout(300);
      assert.equal(asked, before, "the map asks nothing while a limit is in force");
      await context.close();
    }

    // The same start, with the published records: the work shows, marked as old and with its time (#184).
    {
      site.status = fs.readFileSync(path.join(__dirname, "../docs/status/nexus.json"), "utf8");
      const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "ko-KR", deviceScaleFactor: shots ? 2 : 1 });
      let asked = 0;
      await context.route("https://api.github.com/**", route => { if (!route.request().url().endsWith("/rate_limit")) asked += 1; return route.fulfill({ status: 403, body: "{}",
        headers: headers({ "x-ratelimit-limit": "60", "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(Math.ceil(Date.now() / 1000) + 1800) }) }); });
      const page = await context.newPage();
      await page.goto(url);
      await page.waitForSelector("#problem:has-text('아래는 이전 정보입니다')");
      assert.match(await page.textContent("#checked"), /^이전 정보 · .* 기준/);
      assert.ok(Number(await page.textContent("#tab-done b")) > 20);
      assert.equal(await page.textContent("#tab-decide b"), "–"); // an old request is not a task
      await page.click("#tab-done");
      assert.ok(await page.locator(".card").count() >= 10);
      const before = asked;
      if (shots) await page.screenshot({ path: `${shots}/published.png` });
      await page.reload();
      await page.waitForSelector("#problem:has-text('아래는 이전 정보입니다')");
      assert.equal(asked, before, "nothing is asked again before the limit ends");
      await context.close();
      site.status = null;
    }

    // The shared state file (#205): opened ten times with the limit used up, the screen is right and the API is left alone.
    {
      const { demo } = await import("../docs/dashboard/demo.js"), { snapshot } = await import("../scripts/nexus_snapshot.mjs");
      const world = { merged: false, file: null, gone: false }, make = async () => {
        const own = async address => {
          const data = demo(Date.now()), merged_at = new Date().toISOString(), change = world.merged ? { state: "closed", updated_at: merged_at } : {};
          Object.assign(data.issues.find(i => i.number === 909), change, world.merged ? { pull_request: { merged_at } } : {});
          return new Response(JSON.stringify(address.includes("/actions/runs") ? { workflow_runs: [] } : /pulls\/909$/.test(address)
            ? data.pulls.find(p => p.number === 909) : address.includes("/comments") ? data.comments : data.issues));
        };
        world.file = JSON.stringify((await snapshot({ fetch: own })).made);
      };
      await make();
      const context = await browser.newContext({ viewport: { width: 344, height: 882 }, locale: "ko-KR", deviceScaleFactor: shots ? 2 : 1 });
      let asked = 0;
      await context.route("https://api.github.com/**", route => { asked += 1; return route.fulfill({ status: 403, body: "{}",
        headers: headers({ "x-ratelimit-limit": "60", "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(Math.ceil(Date.now() / 1000) + 1800) }) }); });
      await context.route("https://raw.githubusercontent.com/**", async route => {
        if (world.merged) await slowly();
        return world.gone ? route.fulfill({ status: 404, headers: headers(), body: "" }) : route.fulfill({ headers: headers(), contentType: "text/plain", body: world.file });
      });
      const page = await context.newPage(), problems = [];
      page.setDefaultTimeout(10000);
      page.on("pageerror", e => problems.push(e.message));
      await page.clock.install();
      await page.goto(url);
      for (let i = 0; i < 10; i++) {
        await page.waitForSelector(".card, #cards .empty");
        await page.waitForSelector("#checked:has-text('연결됨')");
        await page.reload();
      }
      const other = await context.newPage(); // a second window
      await other.goto(url);
      await other.waitForSelector("#checked:has-text('연결됨')");
      await other.close();
      assert.equal(asked, 0, "opening asks the API nothing");
      await page.waitForSelector("#checked:has-text('연결됨')");
      assert.equal(await page.isVisible("#problem"), false);
      const wanted = Number(await page.textContent("#tab-decide b"));
      assert.ok(wanted > 0);
      assert.match(await page.textContent("#facts"), /자동 갱신 파일.* 생성 · 정상/);
      assert.ok(!/null|undefined/.test(await page.textContent("#facts")));
      if (shots) await page.screenshot({ path: `${shots}/shared.png` });
      // A merge reaches the open screen by itself.
      world.merged = true;
      await make();
      await pass(page, 61e3);
      await page.waitForFunction(n => Number(document.querySelector("#tab-decide b").textContent) === n - 1, wanted);
      assert.equal(asked, 0);
      // Without the file and with the limit used up, the screen says that its data is old.
      world.gone = true;
      await pass(page, 480e3);
      await page.waitForSelector("#problem:has-text('이전 정보입니다')");
      assert.match(await page.textContent("#checked"), /^이전 정보/);
      assert.ok(asked <= 2, `${asked}`);
      assert.deepEqual(problems, []);
      await context.close();
    }

    // Flow and Map: two entries, one tap each, everything about a part on one screen (#153 to #155).
    for (const [name, width, height, touch] of [["folded", 344, 882, true], ["unfolded", 690, 829, true], ["pc", 1280, 800], ["wide-folded", 430, 932, true], ["wide-unfolded", 960, 829]]) {
      const context = await browser.newContext({ viewport: { width, height }, locale: "ko-KR", deviceScaleFactor: shots ? 2 : 1, hasTouch: Boolean(touch) });
      const page = await context.newPage(), problems = [];
      page.setDefaultTimeout(10000);
      page.on("pageerror", e => problems.push(e.message));
      page.on("console", m => problems.push(m.text()));
      await page.goto(`${url}?demo=1`);
      await page.waitForSelector(".card");
      assert.deepEqual(await page.locator("#doors b").allTextContents(), ["Flow", "Map", "DESIGN VAULT"]);
      assert.equal(await page.locator("body > button:visible, #doors button").count(), 5, "three entries besides the two quiet lines");
      const [flow, entry, foot, cards] = await Promise.all(["#open-flow", "#open-map", "footer", "#cards"].map(s => page.locator(s).boundingBox()));
      assert.ok(entry.y > cards.y + cards.height && entry.y < foot.y, "at the end of the first screen");
      assert.deepEqual([flow.y, flow.width, flow.height], [entry.y, entry.width, entry.height]);
      assert.equal(await page.textContent("#flow-line"), "#901 수신 확인"); // the newest work, waiting for its session
      assert.match(await page.textContent("#map-line"), /^정상 \d+ · 구축 중 \d+ · 미확인 \d+$/);
      await page.click("#open-map");
      await page.waitForSelector("#node-gemini.s-bad"); // from the list of runs, which is read once the map is open
      const inside = async selector => {
        const [box, room] = await Promise.all([page.locator(selector).boundingBox(), page.locator("#map-canvas").boundingBox()]);
        return box.x >= room.x - 1 && box.y >= room.y - 1 && box.x + box.width <= room.x + room.width + 1 && box.y + box.height <= room.y + room.height + 1;
      };
      for (const id of ["nexus", "user", "codex", "logos"]) assert.ok(await inside(`#node-${id}`), `${name}: ${id} is seen without moving the map`);
      const covered = await page.$$eval(".node", all => all.filter(g => { const b = g.getBoundingClientRect();
        return document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)?.closest(".node") !== g; }).map(g => g.id));
      assert.deepEqual(covered, [], `${name}: every node can be touched`);
      const text = await page.$$eval(".node", all => all.filter(g => [...g.querySelectorAll("text")].some(t => t.getBBox().width > g.querySelector("rect").getBBox().width - 4)).map(g => g.id));
      assert.deepEqual(text, [], `${name}: names fit into their boxes`);
      const tiny = await page.$$eval(".node rect", all => all.map(r => r.getBoundingClientRect()).filter(b => b.width < 44 || b.height < 44).length);
      assert.equal(tiny, 0, name);
      if (shots) await page.screenshot({ path: `${shots}/${name}-map.png` });
      // Every state has its own pattern, not only its own colour.
      const look = await page.evaluate(() => Object.fromEntries(["ok", "building", "bad", "plan", "optional", "unknown"].map(s => {
        const c = getComputedStyle(document.querySelector(`#map-legend .s-${s}`)); return [s, [c.strokeDasharray, c.strokeWidth, c.stroke]]; })));
      assert.equal(new Set(Object.values(look).map(v => v.slice(0, 2).join())).size, 6, JSON.stringify(look));
      assert.equal(new Set(["ok", "building", "bad", "plan"].map(s => look[s][2])).size, 4);
      const line = state => page.locator(`#map-canvas .wire.s-${state}`).count();
      for (const state of ["ok", "building", "bad", "plan", "unknown"]) assert.ok(await line(state), `${name}: ${state}`);
      // Details open on the same screen, name the cause and do not cover the node.
      await page.click("#node-gemini");
      const panel = await page.textContent("#map-detail");
      assert.match(panel, /장애 원인Gemini 요청이 실패함해결 진행.+다음 조치.+마지막 확인.+근거/);
      assert.doesNotMatch(panel, /null|undefined/);
      const [node, sheet] = await Promise.all([page.locator("#node-gemini").boundingBox(), page.locator("#map-detail").boundingBox()]);
      assert.ok(node.y + node.height <= sheet.y + 1 || node.x + node.width <= sheet.x + 1, `${name}: the panel covers the node`);
      assert.equal(context.pages().length, 1);
      if (shots) await page.screenshot({ path: `${shots}/${name}-map-detail.png` });
      await page.keyboard.press("Escape"); // first the panel, then the map
      assert.ok(await page.isHidden("#map-detail") && await page.isVisible("#map-canvas"));
      assert.equal(await page.evaluate(() => document.activeElement.id), "node-gemini");
      // Zoom, move and back. Moving never opens a node.
      const scale = () => page.$eval("#map-canvas svg > g", g => +/scale\(([\d.]+)/.exec(g.getAttribute("transform"))[1]);
      // It opens at a size that can be read (#155); "전체" then shows all of it.
      await page.click("#map-close");
      await page.click("#open-map");
      const smallest = await page.$$eval("#map-canvas text", all => Math.min(...all.map(t => parseFloat(getComputedStyle(t).fontSize) * t.getScreenCTM().a)));
      assert.ok(smallest >= 11, `${name}: map text of ${smallest}px`);
      await page.click("#map-fit");
      for (const id of ["user", "codex", "others", "ab", "product", "income"]) assert.ok(await inside(`#node-${id}`), `${name}: ${id} is seen in the whole map`);
      const fit = await scale(), box = await page.locator("#node-nexus").boundingBox();
      await page.click("#map-in");
      assert.ok(await scale() > fit * 1.3);
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.x + 90, box.y + 90, { steps: 4 });
      await page.mouse.up();
      assert.ok(await page.isHidden("#map-detail"), "a drag is not a tap");
      await page.mouse.wheel(0, -300);
      await page.waitForFunction(k => +/scale\(([\d.]+)/.exec(document.querySelector("#map-canvas svg > g").getAttribute("transform"))[1] > k, fit * 1.5);
      if (touch) { // two fingers
        await page.click("#map-fit");
        const room = await page.locator("#map-canvas").boundingBox(), cx = room.x + room.width / 2, cy = room.y + room.height / 2;
        const cdp = await context.newCDPSession(page), send = (type, d) => cdp.send("Input.dispatchTouchEvent", { type,
          touchPoints: d === null ? [] : [{ x: cx - d, y: cy, id: 1 }, { x: cx + d, y: cy, id: 2 }] });
        await send("touchStart", 40);
        for (const d of [50, 65, 80]) await send("touchMove", d);
        await send("touchEnd", null);
        assert.ok(await scale() > fit * 1.6, `${name}: pinch ${await scale()} from ${fit}`);
        assert.ok(await page.isHidden("#map-detail"));
        await page.click("#map-fit");
        await page.tap("#node-claude");
        await page.waitForSelector("#map-detail:not([hidden])");
        await page.click("#map-detail-close");
      }
      await page.click("#map-fit");
      assert.equal(await scale(), fit);
      // Keyboard only.
      await page.focus("#map-fit");
      await page.focus("#node-user");
      await page.keyboard.press("Enter");
      assert.equal(await page.evaluate(() => document.activeElement.id), "map-detail-title");
      await page.click("#map-detail-close");
      // The way of one real piece of work, then the same on the map.
      await page.click("#map-close");
      await page.click("#open-flow");
      assert.deepEqual([await page.textContent("#map-title"), await page.isHidden("#map-views")], ["Flow", true]);
      assert.doesNotMatch(await page.textContent("#map-steps"), /null|undefined/);
      await page.selectOption("#map-task", "904");
      assert.equal(await page.locator(".route li").count(), 9);
      assert.match(await page.textContent(".route li.here"), /실행.*지금 단계/);
      if (shots) await page.screenshot({ path: `${shots}/${name}-map-flow.png` });
      await page.click("#map-show-path");
      assert.deepEqual(await page.locator(".sign.way").allTextContents(), ["4", "3", "5"]);
      assert.equal(await page.locator(".sign.way.s-building").textContent(), "5");
      if (shots) await page.screenshot({ path: `${shots}/${name}-map-path.png` });
      await page.click("#map-path-off");
      assert.equal(await page.locator(".sign.way").count(), 0);
      await page.click("#map-close");
      await page.click("#open-flow");
      await page.selectOption("#map-task", "none");
      assert.match(await page.textContent("#map-steps"), /실제로 확인된 상태가 아니며/);
      assert.equal(await page.locator(".route li.s-ok").count(), 0); // the plain route claims nothing
      await page.click("#map-close");
      await page.click("#open-map");
      // The list holds every node and opens the same details.
      await page.click("#map-view-list");
      assert.equal(await page.locator("#map-list button").count(), await page.evaluate(async () => (await import("./map-data.js")).MAP.nodes.length));
      if (shots) await page.screenshot({ path: `${shots}/${name}-map-list.png` });
      await page.click("#item-command");
      assert.match(await page.textContent("#map-detail"), /예정 · 승인 전.*먼저 필요.*로그인/);
      await page.click("#map-detail-close");
      const turn = async view => {
        if (await page.isVisible("#map-close")) await page.click("#map-close");
        await page.click(view === "flow" ? "#open-flow" : "#open-map");
        if (view !== "flow") await page.click(`#map-view-${view}`);
      };
      for (const view of ["board", "flow", "list"]) {
        await turn(view);
        const [over, small] = await page.evaluate(() => [Math.max(...[...document.querySelectorAll("#map, #map-flow, #map-list")].map(b => b.scrollWidth - b.clientWidth)),
          [...document.querySelectorAll("#map button, #map a, #map select")].filter(b => b.offsetParent && (b.getBoundingClientRect().height < 43.5 || b.getBoundingClientRect().width < 43.5)).map(b => b.textContent)]);
        assert.ok(over <= 0, `${name} ${view}: ${over}px too wide`);
        assert.deepEqual(small, [], `${name} ${view}`);
      }
      // Large text and a narrow screen: the list and the panel stay usable.
      await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
      for (const view of ["list", "flow", "board"]) {
        await turn(view);
        const over = await page.evaluate(() => Math.max(...[...document.querySelectorAll("#map, #map-flow, #map-list")].map(b => b.scrollWidth - b.clientWidth)));
        assert.ok(over <= 0, `${name} ${view} at 200%: ${over}px too wide`);
        if (shots) await page.screenshot({ path: `${shots}/${name}-map-200-${view}.png` });
      }
      await page.evaluate(() => { document.documentElement.style.fontSize = ""; });
      await page.click("#map-close");
      assert.equal(await page.evaluate(() => document.activeElement.id), "open-map");
      assert.deepEqual(problems, [], name);
      await context.close();
    }

    // DESIGN VAULT (#191): only a picture whose bytes are the approved ones appears, on every width.
    const design = path.join(__dirname, "../design");
    const shelf = JSON.parse(fs.readFileSync(path.join(design, "approved.json"), "utf8"));
    const files = shelf.filter(i => i.state === "approved" && i.file), logo = files.find(i => i.project === "nexus" && i.asset === "logo");
    const late = JSON.parse(fs.readFileSync(path.join(design, "wanted.json"), "utf8")).some(w => w.project === "nexus" && w.asset === "logo"); // the latest original is not here yet (#244)
    for (const [name, width, height, how, extra] of [["folded", 344, 882, "good"], ["unfolded", 690, 829, "good"], ["pc", 1280, 800, "good"],
      ["dark", 344, 882, "good", "dark"], ["swapped", 344, 882, "swapped"], ["no-picture", 344, 882, "gone"], ["no-list", 344, 882, "offline"]]) {
      const context = await browser.newContext({ viewport: { width, height }, locale: "ko-KR", serviceWorkers: "block", deviceScaleFactor: shots ? 2 : 1 });
      const page = await context.newPage(), problems = [], drive = [];
      page.on("pageerror", e => problems.push(e.message));
      page.on("console", m => { if (m.type() === "error" && !/Failed to load/.test(m.text())) problems.push(m.text()); });
      page.on("request", r => { if (/google/.test(r.url())) drive.push(r.url()); });
      await context.route("https://raw.githubusercontent.com/**", route => {
        const file = new URL(route.request().url()).pathname.split("/main/")[1], picture = /\.(png|webp)$/.test(file);
        if (how === "offline") return route.abort("connectionfailed");
        if (picture && how === "gone") return route.fulfill({ status: 404, headers: headers() });
        // A real picture, but of the other brand: it looks approved and is still the wrong one.
        const from = picture && how === "swapped" ? files.find(i => i.file !== file).file : file;
        return route.fulfill({ headers: headers(), body: fs.readFileSync(path.join(design, "..", from)) });
      });
      await page.goto(`${url}?demo=1`);
      await page.waitForSelector(".card");
      if (extra) await page.evaluate(() => window.nexusTheme.set("dark"));
      await page.click("#open-vault");
      if (how === "offline") {
        await page.waitForSelector("#vault-note:has-text('읽지 못했습니다')");
        assert.equal(await page.locator("#vault article, #vault img").count(), 0);
        assert.ok(await page.isDisabled("#vault-file"));
      } else {
        await page.waitForFunction(n => [...document.querySelectorAll("#vault [role=status]")].filter(s => /일치|열지 못했|다릅니다/.test(s.textContent)).length === n, files.length);
        assert.equal(await page.locator("#vault img").count(), how === "good" ? files.length : 0, name);
        assert.equal(await page.locator("#vault a:has-text('원본 파일')").count(), how === "good" ? files.length : 0, name);
        if (how === "swapped") assert.match(await page.textContent("#vault-nexus-logo"), /승인된 원본과 다릅니다/);
        for (const id of ["common-logo-set", "bch-ui"]) assert.match(await page.textContent(`#vault-${id}`), /승인본 미확보/);
        assert.match(await page.textContent("#vault-nexus-logo"), new RegExp(`${late ? "이전 승인본 \\(앱에 적용 중\\)" : "현재 승인본"} 버전 ${logo.version} · ${logo.approved_on} 승인${late ? ".*최신 승인본 미확보" : ""}.*이전 승인본 · 버전 1.*합본`));
        assert.doesNotMatch(await page.innerText("#vault"), /null|undefined|NaN/); // an asset without a history said "null" once
        // The address of a private file is not on the public page. The search needs the user's own login.
        const html = await page.content();
        for (const id of shelf.flatMap(i => [i.vault, ...(i.source ?? "").match(/(?<=\/d\/)[\w-]+/g) ?? []]).filter(Boolean)) assert.ok(!html.includes(id), id);
        if (logo.vault) assert.equal(await page.getAttribute("#vault-nexus-logo a:has-text('비공개 보관함')", "href"), `https://drive.google.com/drive/search?q=nexus-logo-${logo.version}`);
        assert.equal(await page.getAttribute("#vault-nexus-logo a:has-text('부분만 고치기')", "href"), `studio.html#${logo.id}`); // DESIGN STUDIO (#250)
        // Finding by name, and nothing in place of what is not there (#243).
        await page.fill("#vault-search", "nexus 로고");
        assert.deepEqual(await page.$$eval("#vault article", all => all.filter(a => a.offsetParent).map(a => a.id)), ["vault-nexus-logo", "vault-common-logo-set"]); // the set is a "미확보" that also holds it
        await page.fill("#vault-search", "없는 로고");
        assert.ok(await page.isVisible("#vault-none"));
        assert.equal(await page.locator("#vault-list article:visible").count(), 0);
        await page.fill("#vault-search", "");
        // Drafts come only when asked for, next to the original, and never without both checks.
        const drafts = shelf.filter(i => i.state === "draft" && i.parent === logo.id);
        if (drafts.length) {
          await page.click("#vault-nexus-logo .drafts button");
          await page.waitForFunction(n => [...document.querySelectorAll("#vault .drafts [role=status]")].filter(s => /일치|열지 못했|다릅니다/.test(s.textContent)).length === n, drafts.length);
          assert.equal(await page.locator("#vault .pair img").count(), how === "good" ? 2 * drafts.length : 0, name);
          assert.match(await page.textContent("#vault .drafts"), /승인 전/);
          if (shots) await page.locator("#vault .drafts section").first().screenshot({ path: `${shots}/${name}-draft.png` });
        }
        await page.setInputFiles("#vault-file", path.join(design, "..", files[0].file));
        await page.waitForSelector("#vault-verdict.good");
        await page.setInputFiles("#vault-file", { name: "nexus-logo-2.png", mimeType: "image/png", buffer: Buffer.from("looks the same") });
        await page.waitForSelector("#vault-verdict.failed:has-text('승인본이 아닙니다')");
      }
      for (const size of ["", "200%"]) {
        await page.evaluate(s => { document.documentElement.style.fontSize = s; }, size);
        const over = await page.$$eval("#vault, #vault article, #vault-check", all => all.filter(b => b.scrollWidth > b.clientWidth + 1).map(b => b.id));
        assert.deepEqual(over, [], `${name} ${size}`);
      }
      await page.evaluate(() => { document.documentElement.style.fontSize = ""; });
      const low = await page.$$eval("#vault button, #vault a, #vault summary, #vault input", all => all.filter(b => b.offsetParent && b.getBoundingClientRect().height < 43.5).map(b => b.textContent));
      assert.deepEqual(low, [], name);
      if (shots) {
        await page.$eval("#vault", v => v.scrollTo(0, 0));
        await page.screenshot({ path: `${shots}/${name}-vault.png` });
      }
      await page.click("#vault .top button");
      assert.equal(await page.evaluate(() => document.activeElement.id), "open-vault");
      await page.waitForFunction(() => !document.querySelector("#vault img")); // the close event comes a moment later
      if (shots) await page.locator("#doors").screenshot({ path: `${shots}/${name}-doors.png` });
      assert.deepEqual([problems, drive], [[], []], name);
      await context.close();
    }

    // Copying, the fallback without a clipboard, both entries and the unverified "done" mark.
    for (const [name, width, height] of [["folded", 344, 882], ["pc", 1280, 800]]) {
      const phone = name === "folded", context = await browser.newContext({ viewport: { width, height }, locale: "ko-KR",
        ...(phone ? { userAgent: "Mozilla/5.0 (Linux; Android 16) AppleWebKit/537.36 Chrome/140.0 Mobile Safari/537.36" } : {}),
        deviceScaleFactor: shots ? 2 : 1, permissions: ["clipboard-read", "clipboard-write"] });
      const page = await context.newPage();
      page.setDefaultTimeout(10000);
      // The real services are not contacted: this checks which address a tap opens.
      await context.route(/chatgpt\.com|claude\.ai/, route => route.fulfill({ body: "opened" }));
      await page.goto(`${url}?demo=1`);
      await page.click("#tab-decide");
      const card = page.locator(".card:has(#more-907)");
      // The device is on the folded card, and a press shows every step (#301).
      assert.match(await page.textContent("#device-907"), /💻노트북에서만 가능/);
      assert.match(await page.textContent("#device-908"), /💻📱둘 다 가능/);
      if (shots) await page.locator("#cards").screenshot({ path: `${shots}/${name}-devices.png` });
      // On a phone a laptop's work can be taken along; the steps can still be read there (#366).
      if (phone) {
        assert.equal(await page.textContent("#do-907"), "노트북용 지시 복사");
        await page.click("#do-907");
        await page.waitForSelector("#said:has-text('노트북으로 보내')");
        assert.match(await page.evaluate(() => navigator.clipboard.readText()), /노트북에서만 가능[^]*#guide-907[^]*echo "합성 스위치"/);
      }
      const steps = page.locator(".card:has(#more-907)").getByText(phone ? "순서 보기" : "바로 조치하기", { exact: true });
      await steps.click();
      await page.waitForSelector("#guide[open]");
      assert.equal(await page.textContent("#guide-title"), "저장소 설정에서 합성 스위치를 켜세요.");
      assert.deepEqual(await page.locator("#guide h3").allTextContents(), ["준비물", "순서", "이렇게 나오면 정상", "다르게 나오면", "다 했으면"]);
      assert.equal(await page.locator("#guide .guide-steps > li").count(), 2);
      assert.equal(await page.isVisible("#guide-wrong"), phone); // a phone may read it and is told where to do it
      await page.locator("#guide .copybox:has(#guide-copy-1-0) button").click();
      await page.waitForSelector("#guide-said:has-text('복사했습니다')");
      assert.equal(await page.evaluate(() => navigator.clipboard.readText()), 'echo "합성 스위치" && echo 켜짐');
      const [place] = await Promise.all([context.waitForEvent("page"), page.locator("#guide .place a").click()]);
      await place.waitForURL("https://claude.ai/code/routines");
      await place.close();
      const narrow = await page.evaluate(() => [...document.querySelectorAll("#guide button, #guide .actions a")].filter(b => b.offsetParent && b.getBoundingClientRect().height < 43.5).map(b => b.textContent)
        .concat(document.querySelector("#guide").scrollWidth > document.querySelector("#guide").clientWidth ? ["too wide"] : []));
      assert.deepEqual(narrow, []);
      if (shots) {
        await page.locator("#guide").evaluate(d => { d.scrollTop = 0; });
        await page.screenshot({ path: `${shots}/${name}-guide.png` });
      }
      // Marking is offered here too. It opens the request for a check and finishes nothing.
      await page.click("#guide-mark");
      assert.match(await page.textContent("#guide-end"), /아직 확인 전입니다/);
      await page.click("#guide-mark");
      await page.click("#guide-back");
      assert.equal(await page.locator("#guide[open]").count(), 0);
      // The address that the phone gives leads to the same guide on another device.
      await page.waitForTimeout(100); // the close event comes a moment after the press
      await page.evaluate(() => { location.hash = "#guide-907"; });
      await page.waitForSelector("#guide[open]");
      await page.keyboard.press("Escape");
      await page.waitForFunction(() => !location.hash && !document.querySelector("#guide").open);
      await page.evaluate(() => { location.hash = "#guide-904"; });
      await page.waitForSelector("#said:has-text('지금 할 조치가 없습니다')");
      await page.click("#more-907");
      await steps.click();
      await page.waitForSelector("#guide[open]");
      await page.click("#guide-close");
      // Both requests open filled in, and stay unproven until a record says otherwise (#199).
      await context.route(/github\.com\/.*issues\/new/, route => route.fulfill({ body: "form" }));
      await page.click("#fold-907-pick");
      for (const [ai, host, words] of [["GPT", "chatgpt.com", /전송을 눌러야/], ["Claude", "github.com", /GitHub에서 등록을 눌러야/]]) {
        const [popup] = await Promise.all([context.waitForEvent("page"), card.getByText(`복사하고 ${ai} 열기`, { exact: true }).click()]);
        await popup.waitForURL(u => u.host === host);
        assert.match(decodeURIComponent(popup.url()), new RegExp(`N-907-${ai.toLowerCase()}-`));
        const text = new URL(popup.url()).searchParams.get(ai === "GPT" ? "q" : "body");
        await popup.close();
        assert.equal(await page.evaluate(() => navigator.clipboard.readText()), text);
        await card.getByText(`${ai} · 전달 미확인`).waitFor();
        await page.waitForTimeout(1600); // a press this soon after another one is the same press
        assert.match(await card.textContent(), words);
        assert.equal(await card.getByText(`다시 복사하고 ${ai} 열기`).count(), 1);
      }
      if (shots) await card.screenshot({ path: `${shots}/${name}-sent.png` });
      await page.click("#fold-907-words");
      await page.click("#copy-907");
      await page.waitForSelector("#said:has-text('복사했습니다')");
      const copied = await page.evaluate(() => navigator.clipboard.readText());
      assert.match(copied, /#907[^]*합성 스위치[^]*후속: #907/);
      for (const [label, address] of [["GPT 열기", "https://chatgpt.com/"],
        ["Claude 세션 열기", "https://claude.ai/code/session_demo00000907"]]) {
        const [popup] = await Promise.all([context.waitForEvent("page"), card.getByText(label, { exact: true }).click()]);
        await popup.waitForURL(address);
        await popup.close();
      }
      assert.match(await card.textContent(), /GPT: 관련 대화 주소가 기록되지 않아/);
      const count = await page.textContent("#tab-decide b");
      await page.click("#mark-907");
      assert.match(await card.textContent(), /확인 대기[^]*확인 전입니다/);
      await page.waitForTimeout(1100); // demo times move with the clock; the mark must not depend on them
      await page.reload();
      await card.getByText("GPT · 전달 미확인").waitFor(); // kept over a restart of the page
      await page.click("#fold-907-words");
      await page.waitForSelector("#mark-907[aria-pressed=true]");
      assert.equal(await page.textContent("#tab-decide b"), count); // a mark never resolves anything
      if (shots) await card.screenshot({ path: `${shots}/${name}-marked.png` });
      await page.evaluate(() => { navigator.clipboard.writeText = () => Promise.reject(new Error("denied")); });
      await page.click("#copy-907");
      await page.waitForSelector("#said:has-text('길게 눌러')");
      const selected = () => page.$eval("#words-907", t => [t.value, t.selectionEnd - t.selectionStart, document.activeElement === t]);
      const [value, length, focused] = await selected();
      assert.match(value, /#907[^]*조치했다고 표시함/);
      assert.deepEqual([length, focused], [value.length, true]);
      if (shots) await page.screenshot({ path: `${shots}/${name}-manual.png` });
      await page.click("#refresh"); // a redraw keeps what the user wrote
      await page.fill("#words-907", "내가 고친 글");
      await page.locator("#words-907").press("End");
      await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
      assert.equal(await page.inputValue("#words-907"), "내가 고친 글");
      await page.click("#refresh");
      await page.waitForFunction(() => document.activeElement?.id !== "words-907");
      assert.equal(await page.inputValue("#words-907"), "내가 고친 글");
      await page.click("#reset-907");
      assert.match(await page.inputValue("#words-907"), /^\[NEXUS 조치 요청\] #907/);
      await context.close();
    }

    // One press from the folded card (#366): who gets it is chosen, the whole request is copied, and the place opens. Nothing is really sent.
    await Promise.all([["360", 360, 780, 1], ["390", 390, 844, 1], ["unfolded", 690, 829, 1], ["pc", 1280, 800, 0]].map(async ([name, width, height, touch]) => {
      const context = await browser.newContext({ viewport: { width, height }, locale: "ko-KR", serviceWorkers: "block", hasTouch: Boolean(touch), deviceScaleFactor: shots ? 2 : 1 });
      const page = await context.newPage(), opened = [];
      page.setDefaultTimeout(10000);
      await context.route(/chatgpt\.com|github\.com\/.*issues\/new/, route => { opened.push(route.request().url()); return route.fulfill({ body: "form" }); });
      // Each page keeps its own clipboard here, because the four sizes run at the same time.
      const watch = () => page.evaluate(() => {
        window.copies = [];
        const real = document.execCommand.bind(document);
        document.execCommand = name => { if (window.refuse) return false; const ok = real(name); window.copies.push([ok, window.taken]); return ok; };
        document.addEventListener("copy", event => { window.taken = event.clipboardData.getData("text/plain"); });
        navigator.clipboard.writeText = words => window.refuse ? Promise.reject(new Error("denied")) : (window.copies.push([true, words]), Promise.resolve());
      });
      await page.goto(`${url}?demo=1`);
      await page.waitForSelector(".card");
      await watch();
      const card = n => page.locator(`.card:has(#more-${n})`), press = locator => touch ? locator.tap() : locator.click();
      const last = () => page.evaluate(() => window.copies.at(-1)), field = address => { const u = new URL(address).searchParams; return u.get("q") ?? u.get("body"); };
      // Nothing is opened to see why, what to do, and one big button, and all of it is within the screen.
      for (const tab of ["decide", "trouble"]) {
        await page.click(`#tab-${tab}`);
        const seen = await page.$$eval(".card", all => all.map(c => { const main = [...c.querySelectorAll(".main")], b = main[0]?.getBoundingClientRect(), l = c.getBoundingClientRect();
          return { open: c.querySelector("details").open, mains: main.length, high: b?.height, inside: !b || (b.x >= 0 && b.right <= innerWidth && l.right <= innerWidth), tall: l.height,
            words: c.querySelector(".quick")?.textContent }; }));
        assert.ok(seen.every(c => !c.open && c.mains <= 1 && c.inside && c.tall < height), `${name} ${tab}: ${JSON.stringify(seen)}`);
        assert.ok(seen.filter(c => c.mains).every(c => c.high >= 56 && /멈춘 이유/.test(c.words)));
        assert.equal(seen.filter(c => c.mains).length, tab === "decide" ? 2 : 5);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        if (shots) await page.locator("#cards").screenshot({ path: `${shots}/one-${name}-${tab}.png` });
      }
      assert.deepEqual(await page.$$eval(".act .send", all => all.map(a => a.id.slice(5) + (a.closest(".act").querySelector(".with") ? " with Claude" : ""))),
        ["GPT-921", "Claude-906", "GPT-916 with Claude", "GPT-917 with Claude", "GPT-918 with Claude"]);
      for (const [n, ai, host] of [[921, "GPT", "chatgpt.com"], [906, "Claude", "github.com"], [916, "GPT", "chatgpt.com"]]) {
        await page.waitForTimeout(1600);
        const before = opened.length, [popup] = await Promise.all([context.waitForEvent("page"), press(card(n).locator(".act .send"))]);
        await popup.waitForURL(u => u.host === host);
        const [ok, words] = await last();
        assert.ok(ok);
        assert.equal(words, field(popup.url()), `${name} ${n}: copied and filled in are the same`);
        assert.match(words, new RegExp(`#${n} [^]*요청 ID: N-${n}-${ai.toLowerCase()}-`));
        await popup.close();
        assert.match(await card(n).locator(".act").textContent(), new RegExp(`다시 복사하고 ${ai} 열기[^]*전달 미확인[^]*지시를 복사했습니다`));
        assert.equal(opened.length, before + 1);
        await press(card(n).locator(".act .send")); // the second of two quick presses does nothing
        await page.waitForTimeout(150);
        assert.equal(opened.length, before + 1, `${name} ${n}: pressed twice`);
      }
      // The user acted: GPT checks first and hands the repair to Claude, still from one place.
      await page.click("#tab-decide");
      await press(page.locator("#done-907"));
      assert.match(await card(907).locator(".quick").textContent(), /확인 요청 보내기복사하고 GPT 열기Claude 협업조치 확인 뒤 재개/);
      if (shots) await card(907).screenshot({ path: `${shots}/one-${name}-acted.png` });
      await press(page.locator("#done-907"));
      // Copying refused: the whole text is there, selected, with a way on. Nothing was opened and nothing counts as sent.
      await page.click("#tab-trouble");
      await page.evaluate(() => { window.refuse = true; });
      await page.waitForTimeout(1600);
      const before = opened.length;
      await press(card(917).locator(".act .send"));
      const box = page.locator("#raw-GPT-917");
      await box.waitFor();
      assert.equal(opened.length, before);
      assert.deepEqual(await box.evaluate(t => [t.selectionStart, t.selectionEnd === t.value.length, document.activeElement === t, /요청 ID: N-917/.test(t.value)]), [0, true, true, true]);
      assert.match(await card(917).textContent(), /복사되지 않음/);
      assert.doesNotMatch(await card(917).textContent(), /전달 미확인/);
      if (shots) await card(917).screenshot({ path: `${shots}/one-${name}-refused.png` });
      const [by] = await Promise.all([context.waitForEvent("page"), press(card(917).getByText("ChatGPT 열기", { exact: true }).first())]);
      await by.close();
      // The page did not open: the text is copied, and the same button tries again. (The first way to copy is refused, so the page is opened by the app itself.)
      await page.evaluate(() => { document.activeElement.blur(); window.refuse = false; document.execCommand = () => false; window.realOpen = window.open; window.open = () => null; });
      await page.waitForTimeout(1600);
      await press(card(918).locator(".act .send"));
      await card(918).getByText("화면이 열리지 않음").waitFor();
      await page.evaluate(() => { window.open = window.realOpen; });
      await page.waitForTimeout(1600);
      const [again] = await Promise.all([context.waitForEvent("page"), press(card(918).locator(".act .send"))]);
      await again.waitForURL(u => u.host === "chatgpt.com");
      await again.close();
      await card(918).getByText("전달 미확인").waitFor();
      // Coming back later: what was opened is still known, and it is still not called delivered or copied.
      await page.reload();
      await page.waitForSelector(".card");
      assert.match(await card(918).locator(".act").textContent(), /다시 복사하고 GPT 열기[^]*GPT · 전달 미확인 · ChatGPT에서/);
      await context.close();
    }));

    // The state changed on GitHub after the card was drawn: the press looks again and does not copy the old request. Another session has it.
    {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "ko-KR", serviceWorkers: "block" });
      const page = await context.newPage(), opened = [];
      page.setDefaultTimeout(10000);
      await page.clock.install();
      await context.route(/chatgpt\.com|issues\/new/, route => { opened.push(1); return route.fulfill({ body: "form" }); });
      const { demo } = await import("../docs/dashboard/demo.js");
      let taken = false, down = false;
      await context.route("https://api.github.com/**", async route => {
        if (down) return route.abort();
        const data = demo(Date.now()), at = route.request().url(), iso = new Date().toISOString();
        if (taken) {
          const { deliveries } = await import("../docs/dashboard/help.js"), { build, readComment } = await import("../docs/dashboard/model.js");
          const c = build(data.issues, data.comments.map(readComment).filter(Boolean), Date.now()).cards.find(x => x.number === 906);
          data.issues.push({ ...data.issues[0], number: 990, title: "합성 요청", body: `후속: #906\n요청: ${deliveries(c)[1].id}\n구분: 시험`, created_at: iso, updated_at: iso });
        }
        return route.fulfill({ status: 200, headers: headers({ "content-type": "application/json", "x-ratelimit-remaining": "50", "x-ratelimit-limit": "60", "x-ratelimit-reset": String(Math.round(Date.now() / 1000) + 3600) }),
          body: JSON.stringify(at.includes("/comments") ? data.comments : at.includes("/pulls/") ? data.pulls[0] : data.issues) });
      });
      await page.goto(url);
      await page.waitForSelector(".card");
      await page.click("#tab-trouble");
      const send = page.locator("#send-Claude-906");
      await send.waitFor();
      await page.evaluate(() => { window.copies = 0; document.addEventListener("copy", () => { window.copies++; }); });
      taken = true;
      await page.clock.fastForward(20e3);
      await send.click();
      await page.waitForSelector("#said:has-text('상태가 바뀌었습니다')");
      assert.equal(await send.count(), 0);
      assert.match(await page.locator(".card:has(#more-906)").textContent(), /Claude · 등록됨 · 수신 전/);
      // Without a connection nothing is copied either.
      down = true;
      await page.waitForTimeout(100);
      await page.clock.fastForward(20e3);
      await page.locator("#send-GPT-916").click();
      await page.waitForSelector("#said:has-text('확인하지 못해 복사하지 않았습니다')");
      assert.deepEqual([opened.length, await page.evaluate(() => window.copies)], [0, 0]);
      await context.close();
    }

    // A request that ended at the user again: no button until the user says it is done (#230).
    site.change = (name, body) => name === "demo.js" ? body.replace("  issue(908,", `  issue(990, "다시 확인한 요청 — 조치 요청", 40, "후속: #907\\n요청: N-907-claude-0000000\\n구분: 시험");
  record(990, "blocked", [[39, "accepted"], [30, "blocked"]], 30, { reason: "본인만 가능", needs: "권한", action: "설정 글 붙여 넣기", purpose: "합성", guide: { ...GUIDE, device: "phone" } });
  issue(908,`) : body;
    for (const width of [344, 1280]) {
      const context = await browser.newContext({ viewport: { width, height: 882 }, locale: "ko-KR", serviceWorkers: "block", deviceScaleFactor: shots ? 2 : 1 });
      const page = await context.newPage();
      page.setDefaultTimeout(10000);
      await page.goto(`${url}?demo=1`);
      await page.click("#tab-decide");
      await page.click("#more-990");
      const card = page.locator(".card:has(#more-990)"), ask = card.locator(".send"), mark = card.locator("#done-990");
      assert.equal(await ask.count(), 0);
      await page.click("#fold-990-pick");
      assert.match(await card.textContent(), /GPT와 Claude: 이미 다시 확인했고/);
      if (shots) await card.screenshot({ path: `${shots}/settled-${width}.png` });
      await mark.click();
      await ask.first().waitFor();
      assert.deepEqual(await ask.allTextContents(), ["복사하고 GPT 열기", "복사하고 Claude 열기"]);
      assert.match(await card.locator(".act").textContent(), /^복사하고 GPT 열기Claude 협업/);
      assert.match(decodeURIComponent(await ask.first().getAttribute("href")), /조치했다고\+?\s?표시함/);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await context.close();
    }
    site.change = (_, body) => body;

    // An open app replaces itself after a deployment and keeps its place.
    const context = await browser.newContext({ viewport: { width: 344, height: 882 }, locale: "ko-KR" });
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    await page.goto(`${url}?demo=1`);
    await page.waitForFunction(() => navigator.serviceWorker.controller);
    await page.click("#tab-trouble");
    await page.click("#more-906");
    await page.click("#chip-906");
    await page.click("#open-flow");
    const cdp = await context.newCDPSession(page);
    assert.deepEqual((await cdp.send("Page.getAppManifest")).errors, []);
    assert.deepEqual((await cdp.send("Page.getInstallabilityErrors")).installabilityErrors
      .filter(e => e.errorId !== "in-incognito"), []);
    const before = await version(page);

    // First only sw.js is new, as in the middle of a deployment. Nothing may change yet.
    site.change = (name, body) => name === "sw.js" ? body.replace(VERSION, NEXT) : body;
    const resume = () => page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await resume();
    await page.waitForTimeout(1000);
    assert.equal(await version(page), before);
    assert.deepEqual(await page.evaluate(() => caches.keys()), [`ab-dashboard-${before}`]);
    site.change = (_, body) => body.replace(VERSION, NEXT);
    await resume();
    await page.waitForSelector(`meta[content="${NEXT}"]`, { state: "attached" });
    await page.waitForSelector("#map[open] #map-flow:not([hidden])"); // the map is still there after the update
    await page.click("#map-close");
    await page.waitForSelector("#tab-trouble[aria-pressed=true]");
    await page.waitForSelector("#chip-906[aria-expanded=true]"); // and so is the work that was chosen on the first screen
    assert.ok(await page.locator("details:has(#more-906)").evaluate(d => d.open && Boolean(d.querySelector("textarea"))));
    assert.deepEqual(await page.evaluate(() => caches.keys()), [`ab-dashboard-${NEXT}`]);
    assert.match(await page.textContent("#facts"), new RegExp(NEXT));
    await context.close();
    site.change = (_, body) => body;

    // Each connection problem names its cause, and recovery needs no action.
    const api = await browser.newContext({ viewport: { width: 344, height: 882 }, locale: "ko-KR",
      deviceScaleFactor: shots ? 2 : 1 });
    let mode = "ok", slow = false, reads = 0;
    await api.route("https://api.github.com/**", async route => {
      reads += 1;
      if (slow) await slowly();
      const probe = route.request().url().endsWith("/rate_limit");
      if (mode === "network" || (mode === "cors" && !probe)) return route.abort("connectionfailed");
      const limited = mode === "limit";
      return route.fulfill({ status: limited ? 403 : mode === "http" ? 502 : 200, contentType: "application/json",
        headers: headers({ "x-ratelimit-limit": "60", "x-ratelimit-remaining": limited ? "0" : "42",
          "x-ratelimit-reset": String(Math.ceil(Date.now() / 1000) + 1800) }), body: "[]" });
    });
    const live = await api.newPage();
    live.setDefaultTimeout(10000);
    await live.clock.install();
    await live.goto(url);
    await live.waitForSelector("#checked:has-text('기준')");
    assert.match(await live.textContent("#facts"), /HTTP 200.*42회 \/ 60회/);
    for (const [name, words] of [["network", /네트워크 오류 · HTTP 응답 없음/], ["cors", /CORS.*HTTP 응답 없음/],
      ["http", /GitHub 오류 응답 · HTTP 502/], ["limit", /조회 한도 도달 · HTTP 403/]]) {
      // Right after an automatic read, so that the next one cannot come before the press: it would meet the problem first and close the button (#331).
      const before = reads;
      for (let n = 0; reads === before; n++) { assert.ok(n < 200, "no automatic read"); await pass(live, 3e3); }
      await pass(live, 6e3); // a press right after a read gets the same answer
      mode = name;
      await live.click("#refresh");
      await live.waitForSelector("#problem:not([hidden])");
      const text = await live.textContent("#problem");
      assert.match(text, words);
      assert.match(text, /이전 정보입니다.*자동으로 다시 조회합니다/);
      assert.match(await live.textContent("#checked"), /^이전 정보/);
      assert.equal(await live.textContent("#tab-decide"), "–조치 필요 · 미확인"); // never "nothing to do"
      if (shots) await live.screenshot({ path: `${shots}/error-${name}.png` });
      assert.match(await live.textContent("#overview-note"), /^이전 정보입니다/);
      assert.deepEqual(await live.$eval("#overview-way", w => ({ ...w.dataset })), { in: "unknown", out: "unknown" });
      // The map claims nothing it cannot read. Only a broken connection is red; a used-up limit is a pause.
      await live.click("#open-map");
      assert.match(await live.textContent("#map-note"), /이전 정보$/);
      assert.equal(await live.locator("#map-canvas .node.s-ok").count(), 0);
      assert.match(await live.textContent("#flow-line"), /^이전 정보 · /);
      assert.equal(await live.locator("#map-canvas .wire.s-bad").count(), name === "limit" ? 0 : 1);
      if (shots) await live.screenshot({ path: `${shots}/map-error-${name}.png` });
      await live.click("#map-close");
      await settled(live); // opening the map asks for the list of runs
      assert.equal(await live.isDisabled("#refresh"), name === "limit");
      mode = "ok";
      slow = name === "network"; // recovery does not depend on how fast the machine is (#331)
      await pass(live, name === "limit" ? 2100e3 : 310e3); // nothing is asked before a limit ends
      await live.waitForSelector("#problem", { state: "hidden" });
      slow = false;
      assert.match(await live.textContent("#map-line"), /^정상/);
    }

    // A request is checked again right before the user acts on it (#113, the case of PR #110).
    const { demo } = await import("../docs/dashboard/demo.js");
    const github = await browser.newContext({ viewport: { width: 344, height: 882 }, locale: "ko-KR",
      permissions: ["clipboard-read", "clipboard-write"] });
    const state = { merged: false, fail: false, reads: 0 };
    await github.addInitScript(() => localStorage.removeItem("nexus-feed")); // each case starts new
    await github.route("https://api.github.com/**", route => {
      const address = route.request().url(), data = demo(Date.now());
      if (state.fail) return route.fulfill({ status: 502, headers: headers({}), body: "" });
      state.reads += 1;
      const merged_at = state.merged ? new Date().toISOString() : null;
      const change = state.merged ? { state: "closed", updated_at: merged_at } : {};
      Object.assign(data.issues.find(i => i.number === 909), change, { pull_request: { merged_at } });
      Object.assign(data.pulls.find(p => p.number === 909), change, { merged_at });
      const body = /\/pulls\/909$/.test(address) ? data.pulls.find(p => p.number === 909)
        : address.includes("/comments") ? data.comments : data.issues;
      return route.fulfill({ status: 200, contentType: "application/json", headers: headers({}), body: JSON.stringify(body) });
    });
    await github.route("https://github.com/**", route => route.fulfill({ body: "opened" }));
    const phone = async () => {
      Object.assign(state, { merged: false, fail: false });
      const app = await github.newPage();
      app.setDefaultTimeout(10000);
      await app.clock.install();
      await app.goto(url);
      await app.click("#tab-decide");
      await app.click("#more-908");
      await app.click("#fold-908-words");
      await app.waitForSelector("#copy-908");
      await settled(app);
      await app.clock.fastForward(20e3); // the read on the screen is no longer from this moment
      return app;
    };
    const gone = app => app.waitForSelector(".card:has(#more-908)", { state: "detached" });
    // Work that was read before the connection broke is not painted as if it held now (#210).
    {
      const app = await phone(), paint = () => app.$$eval(".chip[id^=chip-]", all => all.map(c => [getComputedStyle(c).backgroundColor, c.getAttribute("aria-label")]));
      assert.ok(new Set((await paint()).map(c => c[0])).size >= 3, "each state has its colour");
      state.fail = true;
      await app.click("#refresh");
      await app.waitForSelector("#problem:not([hidden])");
      const old = await paint();
      assert.ok(old.length > 3 && old.every(([back, words]) => back === "rgb(142, 142, 147)" && /대기, 이전 정보 · /.test(words)), JSON.stringify(old));
      await app.click(".chip[id^=chip-]");
      assert.match(await app.innerText("#where"), /이전 정보 · /);
      if (shots) await app.locator("#overview").screenshot({ path: `${shots}/old-overview.png` });
      await app.close();
    }
    for (const press of ["#copy-908", ".card:has(#more-908) .actions .main"]) {
      const app = await phone();
      await app.evaluate(() => navigator.clipboard.writeText("before"));
      state.merged = true;
      await app.click(press);
      await app.waitForSelector("#said:has-text('더 유효하지 않습니다')");
      if (press !== "#copy-908") assert.match(await app.innerText("#guide-stop"), /더 유효하지 않습니다/); // the open guide says so too (#301)
      await gone(app);
      assert.equal(await app.evaluate(() => navigator.clipboard.readText()), "before", press);
      assert.equal(github.pages().length, 1, press);
      await app.close();
    }
    const still = await phone(); // nothing changed: the action goes on
    await still.click(".card:has(#more-908) .actions .main");
    const [popup] = await Promise.all([github.waitForEvent("page"), still.click("#guide .place a")]);
    await popup.waitForURL(/\/pull\/909$/);
    await popup.close();
    // Coming back from GitHub right after merging must not show the old request.
    await still.clock.fastForward(5e3);
    state.merged = true;
    await still.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await gone(still);
    await still.close();
    const failing = await phone();
    state.fail = true;
    await failing.click("#copy-908");
    await failing.waitForSelector("#said:has-text('최신 상태를 확인하지 못했습니다')");
    assert.equal(await failing.textContent("#tab-decide b"), "–");
    await failing.click("#tab-trouble");
    assert.match(await failing.textContent(".card:has(#more-908)"), /최신 상태 미확인/);
    await github.close();

    // Windows and restarts share one read, and a limit is kept by all of them (#127).
    const device = await browser.newContext({ viewport: { width: 344, height: 882 }, locale: "ko-KR",
      deviceScaleFactor: shots ? 2 : 1 });
    let asked = 0, left = 60;
    const reset = Math.ceil(Date.now() / 1000) + 1800;
    await device.route("https://api.github.com/**", async route => {
      const address = route.request().url(), data = demo(Date.now() - 60e3);
      const head = () => headers({ "x-ratelimit-limit": "60", "x-ratelimit-remaining": String(left), "x-ratelimit-reset": String(reset) });
      if (address.endsWith("/rate_limit")) return route.fulfill({ status: 200, headers: head(),
        body: JSON.stringify({ resources: { core: { limit: 60, remaining: left, reset } } }) });
      asked += 1;
      if (!left) return route.fulfill({ status: 403, headers: head(), body: '{"message":"API rate limit exceeded for 192.0.2.1."}' });
      left -= 1;
      await new Promise(done => setTimeout(done, 100));
      return route.fulfill({ status: 200, contentType: "application/json", headers: head(), body: JSON.stringify(
        /\/pulls\/909$/.test(address) ? data.pulls.find(p => p.number === 909) : address.includes("/comments") ? data.comments : data.issues) });
    });
    const start = async () => { const p = await device.newPage(); p.setDefaultTimeout(10000); await p.goto(url);
      await p.waitForSelector(".card"); await p.waitForSelector("#checked:not(:has-text('조회 중'))"); return p; };
    const one = await start(), [two, three] = await Promise.all([start(), start()]);
    await one.reload();
    await one.waitForSelector(".card");
    await one.click("#refresh");
    await one.waitForTimeout(500);
    assert.ok(asked <= 6, `${asked} requests for three windows, a reload and a press`); // 3, and 2 or 3 if the press was late
    const stored = await one.evaluate(() => localStorage.getItem("nexus-feed"));
    assert.ok(stored.includes('"comments"') && !stored.includes("agent-run:v1"));
    left = 0;
    await one.waitForTimeout(5100);
    const spent = asked;
    await one.click("#refresh");
    for (const p of [one, two, three]) await p.waitForSelector("#problem:has-text('조회 한도 도달 · HTTP 403')");
    await two.reload();
    await two.waitForSelector("#problem:has-text('조회 한도 도달 · HTTP 403')");
    assert.ok(await two.locator(".card").count() > 0, "the previous records stay after a restart");
    assert.ok(await two.isDisabled("#refresh"));
    assert.equal(asked, spent + 1);
    assert.ok(!(await two.textContent("body")).includes("192.0.2.1"));
    if (shots) await two.screenshot({ path: `${shots}/limit-restart.png` });
    await device.close();

    // Offline: the app opens from its own files and says why there is no data.
    await live.evaluate(() => navigator.serviceWorker.ready);
    mode = "network"; // mocked replies would arrive even offline
    await api.setOffline(true);
    await live.reload();
    await live.waitForSelector("#problem:not([hidden])");
    assert.match(await live.textContent("#problem"), /인터넷 연결 없음.*아래는 이전 정보입니다/);
    await live.click("#open-map"); // from its own files, without a connection
    assert.match(await live.getAttribute("#node-nexus", "aria-label"), /장애/);
    await live.click("#node-nexus");
    assert.match(await live.textContent("#map-detail"), /장애 원인인터넷 연결 없음/);
    if (shots) await live.screenshot({ path: `${shots}/map-offline.png` });
    const kept = await live.evaluate(async () => {
      const urls = [];
      for (const name of await caches.keys()) {
        for (const request of await (await caches.open(name)).keys()) urls.push(request.url);
      }
      return urls;
    });
    assert.ok(kept.length && kept.every(u => u.startsWith(url)), kept.join());
    await api.close();

    // An app installed from an earlier release: one restart brings the new version for good.
    if (old) {
      site.root = old;
      const phone = await browser.newContext({ viewport: { width: 344, height: 882 } });
      const app = await phone.newPage();
      await app.goto(`${url}?demo=1`);
      await app.waitForFunction(() => navigator.serviceWorker.controller);
      console.log("old title:", await app.title());
      site.root = APP;
      await app.close();
      const again = await phone.newPage();
      await again.goto(`${url}?demo=1`);
      const latest = fs.readFileSync(path.join(APP, "index.html"), "utf8").match(VERSION)[0];
      // The app reloads itself once, so wait for the finished new screen instead of a fixed time.
      await again.waitForFunction(v => document.querySelector('meta[name="version"]')?.content === v &&
        document.querySelector(".card"), latest);
      console.log("after one restart:", await again.title(), await version(again), await again.evaluate(() => caches.keys()));
      assert.equal(await version(again), latest);
      await phone.close();
    }
  } catch (error) {
    // What each window showed when it went wrong, so that a failure that comes and goes explains itself (#331). Only made-up data is on it.
    for (const page of browser.contexts().flatMap(c => c.pages())) console.error("at the failure:", page.url(), await Promise.race([
      page.evaluate(() => ["checked", "problem"].map(id => document.getElementById(id)?.textContent).join(" | ")).catch(e => e.message),
      new Promise(done => setTimeout(done, 2000, "no answer from the page"))]));
    throw error;
  } finally {
    await browser.close();
    server.close();
  }
}

main().then(() => console.log("browser checks passed"), error => { console.error(error); process.exitCode = 1; });
