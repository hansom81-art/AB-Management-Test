// The ledger as the owner's Apps Script serves it (#269), in a real Chromium. Made-up requests only.
const assert = require("node:assert"), path = require("node:path"), { chromium } = require("playwright"), { world } = require("./request_alert_world.cjs"), { month, ask } = require("./live_ledger_book.cjs");
const { execFileSync } = require("node:child_process");
const APP = "https://script.google.com/macros/s/TEST_id-1/exec", SHOTS = process.env.SHOTS;
const HOME = "https://hansom81-art.github.io", APPS = "https://n-test-script.googleusercontent.com", DOCS = path.join(__dirname, "../docs");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".webmanifest": "application/manifest+json" };

/** Google's page opens with the board (#402). The whole ledger is a page inside it, behind one press. */
async function whole(page, board = page.frames().find(f => f.url().startsWith(APPS)) ?? page.mainFrame()) {
  await board.locator("#count").getByText("미처리").waitFor(); // it has read the sheet
  if (await board.locator("#full").isHidden()) await board.click("#all");
  await board.locator("#full iframe").waitFor();
  const inner = page.frames().find(f => f.url() === "about:srcdoc");
  await inner.waitForSelector("#kpi");
  return inner;
}
/** AB WORKSPACE shows the ledger at the top of 업무현황 (#277). Google is played as it is: its page, a frame of another address in it, and its refusal to be framed. */
async function inside(browser, w) {
  const start = async (size, how = {}) => {
    const { login = false, site = HOME, scheme = "light", installed = false, claude = false } = how; // `how.old` may change while the page is open
    const context = await browser.newContext({ viewport: size, locale: "ko-KR", timezoneId: "Asia/Seoul", colorScheme: scheme, serviceWorkers: "block", deviceScaleFactor: SHOTS ? 2 : 1 });
    await context.exposeFunction("server", (name, args) => { try { return { ok: w.run(name, ...args) }; } catch (e) { return { no: e.message }; } });
    await context.addInitScript(origin => {
      if (location.origin !== origin) return;
      const runner = (ok, no) => new Proxy({}, { get: (_, name) => name === "withSuccessHandler" ? f => runner(f, no) : name === "withFailureHandler" ? f => runner(ok, f)
        : (...args) => { window.server(name, args).then(r => ("no" in r ? no(new Error(r.no)) : ok(r.ok))); } });
      window.google = { script: { run: runner() } };
    }, APPS);
    await context.route("**/*", async route => {
      const url = new URL(route.request().url()), html = (body, headers = {}) => route.fulfill({ contentType: "text/html; charset=utf-8", body, headers });
      if (url.origin === "https://script.google.com") {
        if (login) return route.fulfill({ status: 302, headers: { location: "https://accounts.google.com/signin" } });
        const out = w.code_("doGet")({ parameter: Object.fromEntries(url.searchParams) });
        return html(`<body style="margin:0"><iframe src="${APPS}/page${url.search}" style="position:absolute;border:0;width:100%;height:100%"></iframe>`, how.old || out.frames !== "all" ? { "X-Frame-Options": "SAMEORIGIN" } : {});
      }
      if (url.origin === APPS) { if (how.slow) await how.slow; return html(how.page ?? w.code_("doGet")({ parameter: Object.fromEntries(url.searchParams) }).html); }
      if (url.origin === "https://claude.ai") { how.asked = true; return html("claude"); }
      if (url.origin !== site) return route.abort();
      if (site !== HOME) return html(`<iframe src="${APP}?v=ledger" width="800" height="600"></iframe>`);
      const file = path.join(DOCS, url.pathname.replace("/AB-Management-Test/", "/").replace(/\/$/, "/index.html"));
      if (installed && file.endsWith("ledger.css")) return route.fulfill({ contentType: TYPES[".css"], body: String(require("node:fs").readFileSync(file)).replace("display-mode: standalone", "display-mode: browser") });
      return require("node:fs").existsSync(file) ? route.fulfill({ contentType: TYPES[path.extname(file)], body: require("node:fs").readFileSync(file) }) : route.fulfill({ status: 404, body: "" });
    });
    const page = await context.newPage();
    page.wrong = [];
    page.on("pageerror", e => page.wrong.push(e.message));
    await page.clock.install({ time: new Date(w.now) });
    if (site !== HOME) { await page.goto(`${site}/`); return page; }
    await page.goto(`${HOME}/AB-Management-Test/workspace/`);
    await page.evaluate(a => self.requestDoor.set(a), APP); // as the alerts leave it on the phone: nothing to register
    if (claude) { await page.evaluate(() => localStorage.setItem("ab-workspace.links", JSON.stringify({ requests: { dashboard: "https://claude.ai/artifact/SYNTHETICsynthetic1234" } }))); await page.reload(); }
    await page.click('main a[href="#status"]');
    return page;
  };
  const ledger = page => page.frames().find(f => f.url().startsWith(APPS));

  for (const [name, size, more] of [["pc", { width: 1280, height: 800 }], ["fold", { width: 344, height: 882 }], ["phone", { width: 390, height: 844 }], ["dark", { width: 390, height: 844 }, { scheme: "dark" }]]) {
    const page = await start(size, more);
    await page.waitForSelector(".live.shown");
    await ledger(page).getByText("닫은 동안 적은 요청").first().waitFor(); // the board, without another press
    assert.ok(await ledger(page).evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name}: the board`);
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `inside-board-${name}.png`) });
    const f = await whole(page), box = await page.locator(".live iframe").boundingBox();
    await f.getByText("닫은 동안 적은 요청").first().waitFor(); // what the sheet holds now, without another press
    assert.ok(box.y < size.height / 2 && box.height > size.height / 2 && box.width > size.width * 0.8, `${name}: ${JSON.stringify(box)}`);
    assert.ok(box.y < (await page.locator(".system").boundingBox()).y, `${name}: above the links`);
    assert.ok(await f.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name}: the ledger is not wider than its frame`);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name);
    assert.equal(await f.locator("#requests").getAttribute("target"), "_blank"); // it does not take AB WORKSPACE away
    assert.equal(await page.locator('main .list a[href="#work"]').count(), 1); // the menus below are still there
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `inside-${name}.png`) });
    // It follows the sheet while it is open.
    if (name === "pc") {
      w.values.push(ask(5, "2026-12-28", "열어 둔 동안 적은 요청"));
      for (let i = 0; i < 6; i++) { await page.clock.runFor(60000); await new Promise(r => setTimeout(r, 100)); }
      await f.getByText("열어 둔 동안 적은 요청").first().waitFor();
    }
    // Another screen and back: shown again. The home screen keeps its calendar.
    await page.click(".tabs a[href='#home']");
    await page.waitForSelector(".planner .month");
    await page.click("main a[href='#status']");
    await page.waitForSelector(".live.shown");
    // The address is not written into the public app's storage, and a removed one takes the ledger away.
    assert.equal(await page.evaluate(() => localStorage.length), 0);
    assert.deepEqual(page.wrong, [], name);
    await page.context().close();
  }
  // From the home screen the ledger is the whole window and the app is not left, so Google's own page is never the one on top (#360).
  for (const [name, size] of [["phone", { width: 390, height: 844 }], ["cover", { width: 344, height: 882 }], ["fold", { width: 884, height: 1104 }], ["pc", { width: 1280, height: 800 }]]) for (const claude of [false, true]) { // Claude's ledger registered as well changes nothing (#394)
    const how = { claude }, page = await start(size, how), tops = [];
    page.on("framenavigated", f => { if (f === page.mainFrame()) tops.push(new URL(f.url()).origin); });
    await page.click(".tabs a[href='#home']");
    const alone = async () => {
      await page.waitForSelector(".whole.shown");
      await ledger(page).getByText("닫은 동안 적은 요청").first().waitFor();
      if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `board-${name}.png`) });
      const f = await whole(page);
      await f.getByText("닫은 동안 적은 요청").first().waitFor();
      assert.deepEqual(await page.locator("iframe").boundingBox(), { x: 0, y: 0, ...size }, name);
      assert.equal(await page.locator("header, nav, footer, .waiting").filter({ visible: true }).count(), 0, name);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.documentElement.scrollHeight <= innerHeight), name);
      assert.ok(await f.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name);
      assert.ok(await f.locator("#kpi").isVisible() && await f.locator("[data-v=find]").isVisible(), `${name}: the counts, the departments and the search`);
      await f.locator("[data-v=find]").click(); // it takes presses
      await f.locator("#q").waitFor();
      await f.locator("[data-v=dept]").click(); // the ledger remembers its last view
      assert.equal(page.context().pages().length, 1);
    };
    for (let i = 0; i < 2; i++) { // the first time, and again
      await page.click(".cards a:has-text('경영지원 업무현황')");
      await alone();
      if (SHOTS && !i) await page.screenshot({ path: path.join(SHOTS, `alone-${name}.png`) });
      await page.clock.runFor(30000); // the wait is over: it stays
      assert.equal(await page.locator(".whole.shown").count(), 1);
      if (!i) { await page.reload(); await alone(); }
      if (name === "pc") assert.equal(await page.locator(".whole > .up").isVisible(), false); // a browser has its own way back
      await page.goBack();
      await page.waitForSelector(".planner .month");
      assert.ok(await page.locator("nav.tabs").isVisible());
    }
    assert.ok(tops.every(o => o === HOME) && !how.asked, `${name}: ${tops}`);
    if (name === "fold") { // folded and opened again while the ledger is there
      await page.click(".cards a:has-text('경영지원 업무현황')");
      await alone();
      for (const to of [{ width: 344, height: 882 }, size]) {
        await page.setViewportSize(to);
        await page.waitForFunction(w => document.querySelector("iframe").getBoundingClientRect().width === w, to.width);
        assert.deepEqual(await page.locator("iframe").boundingBox(), { x: 0, y: 0, ...to });
        assert.ok(await ledger(page).evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${to.width}`);
      }
    }
    assert.equal(await page.evaluate(() => localStorage.length), claude ? 1 : 0);
    assert.deepEqual(page.wrong, [], name);
    await page.context().close();
  }
  // Every other way to the ledger inside the app keeps to the app too, and leads back to where it was opened (#362).
  const STATUS = "main a[href='#status']", ways = [
    ["#status", ".live.shown > .button", ".live.shown"], ["#status", ".launch a:has-text('업무 대장')", ".live.shown"], ["#work/requests", "main a:has-text('업무 대장에서 요청 보기')", ".views"]];
  for (const [name, size] of [["phone", { width: 390, height: 844 }], ["cover", { width: 344, height: 882 }], ["fold", { width: 884, height: 1104 }], ["pc", { width: 1280, height: 800 }]]) {
    const page = await start(size), tops = [];
    page.on("framenavigated", f => { if (f === page.mainFrame()) tops.push(new URL(f.url()).origin); });
    for (const [from, press, back] of ways) for (let i = 0; i < 2; i++) { // the first time, and again
      await page.evaluate(h => { location.hash = h; }, from);
      await page.waitForSelector(back);
      await page.click(press);
      await page.waitForSelector(".whole.shown");
      const f = await whole(page);
      await f.getByText("닫은 동안 적은 요청").first().waitFor();
      assert.deepEqual(await page.locator("iframe").boundingBox(), { x: 0, y: 0, ...size }, `${name} ${press}`);
      // The details: a department, a state, one request, the search. None of them leaves the page.
      await f.locator("[data-v=dept]").click();
      await f.locator("[data-pick]").first().click();
      await f.locator("#kpi [data-status]").first().click();
      await f.locator("#list details summary").first().click();
      await f.locator("[data-v=goods]").click();
      await f.locator("[data-v=dept]").click();
      assert.equal(page.context().pages().length, 1, `${name} ${press}: no other window`);
      await page.goBack();
      await page.waitForSelector(back);
      assert.equal(await page.evaluate(() => location.hash), from);
    }
    assert.ok(tops.every(o => o === HOME), `${name}: ${tops}`);
    // The request screen changes things, so Google keeps it out of other pages: it still opens by itself, in its own window, from both places.
    assert.notEqual(w.code_("doGet")({ parameter: {} }).frames, "all");
    await page.evaluate(() => { location.hash = "#work/requests"; });
    await page.waitForSelector(`main a[href="${APP}"][target=_blank]`);
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `requests-${name}.png`) });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name);
    await page.click("main a:has-text('업무 대장에서 요청 보기')");
    await page.waitForSelector(".whole.shown");
    const [tab] = await Promise.all([page.context().waitForEvent("page"), (await whole(page)).locator("#requests").click()]);
    await tab.waitForURL(APP);
    assert.equal(await page.locator(".whole.shown").count(), 1); // the ledger stays behind it
    assert.deepEqual(page.wrong, [], name);
    await page.context().close();
  }
  // The code that may not be framed: the reason stands there, one more press leads to Google's own address, and back leads to where it was pressed. After two refusals 업무현황 still tries,
  // and so does the full screen behind its reason.
  {
    const how = { old: true }, page = await start({ width: 390, height: 844 }, how);
    for (let i = 0; i < 3; i++) {
      await page.evaluate(() => { location.hash = "#work/requests"; });
      await page.waitForSelector(".views");
      await page.click("main a:has-text('업무 대장에서 요청 보기')");
      if (i < 2) { await page.waitForSelector(".whole .waiting"); await new Promise(r => setTimeout(r, 300)); await page.clock.runFor(21000); }
      await page.click("button:text-is('Google에서 로그인하고 열기')"); // never by itself (#394)
      await page.waitForURL(`${APP}?v=ledger`);
      await page.goBack();
      await page.waitForSelector(".views");
      assert.equal(await page.evaluate(() => location.hash), "#work/requests");
    }
    how.old = false; // the code is changed
    await page.click(STATUS);
    await page.waitForSelector(".live.shown");
    await page.click(".live > .button");
    await page.waitForSelector(".whole.shown");
    await page.context().close();
  }
  // Installed on a PC there is no back button, so a way home stands above the ledger and not on it. The browser cannot play an installed app, so the rule is told that it is one.
  {
    const page = await start({ width: 1280, height: 800 }, { installed: true }), up = page.locator(".whole > .up");
    await page.click(".tabs a[href='#home']");
    await page.click(".cards a:has-text('경영지원 업무현황')");
    await page.waitForSelector(".whole.shown");
    const [link, inner] = [await up.boundingBox(), await page.locator("iframe").boundingBox()];
    assert.ok(link.height >= 44 && link.y + link.height <= inner.y && inner.y + inner.height === 800, JSON.stringify([link, inner]));
    assert.equal(await up.innerText(), "‹ 홈");
    await up.click();
    await page.waitForSelector(".planner .month");
    await page.click(STATUS);
    await page.click(".live.shown > .button");
    await page.waitForSelector(".whole.shown");
    assert.equal(await up.innerText(), "‹ 업무현황");
    await up.click();
    await page.waitForSelector(".live.shown");
    await page.context().close();
  }
  // A ledger that comes late, after the reason was shown, still shows by itself.
  {
    let come; const how = {}, page = await start({ width: 390, height: 844 }, how);
    await page.click(".tabs a[href='#home']");
    how.slow = new Promise(r => { come = r; });
    await page.click(".cards a:has-text('경영지원 업무현황')");
    await page.waitForSelector(".whole .waiting");
    await page.clock.runFor(31000);
    await page.getByText("Google 로그인이 끝났거나").waitFor();
    come();
    await page.waitForSelector(".whole.shown");
    assert.equal(await page.locator(".waiting").count(), 0);
    assert.equal(await page.evaluate(() => localStorage.getItem("ab-workspace.frame")), null);
    await page.context().close();
  }
  // The code that may not be framed yet: one press from the reason, and Google's own page fills the window (#358).
  {
    const size = { width: 884, height: 1104 }, page = await start(size, { old: true });
    await page.click(".tabs a[href='#home']");
    await page.click(".cards a:has-text('경영지원 업무현황')");
    await page.waitForSelector(".whole .waiting");
    await new Promise(r => setTimeout(r, 300));
    await page.clock.runFor(21000);
    await page.click("button:text-is('Google에서 로그인하고 열기')");
    await page.waitForURL(`${APP}?v=ledger`);
    await ledger(page).getByText("닫은 동안 적은 요청").first().waitFor();
    assert.deepEqual(await page.locator("iframe").boundingBox(), { x: 0, y: 0, ...size });
    await page.goBack();
    await page.waitForSelector(".planner .month");
    assert.deepEqual(page.wrong, []);
    await page.context().close();
  }
  // The code before this one, or no login: no empty or broken frame, but the reason, and the full screen has the way on.
  for (const how of [{ old: true }, { login: true }]) {
    const page = await start({ width: 390, height: 844 }, how), go = page.locator(".live > .button");
    await go.waitFor();
    assert.equal(await go.getAttribute("href"), "#ledger");
    await new Promise(r => setTimeout(r, 300));
    await page.clock.runFor(16000);
    await page.getByText("이 화면 안에 업무 대장을 표시하지 못했습니다").waitFor();
    assert.equal(await page.locator(".live.shown").count(), 0);
    assert.equal(await page.locator(".live iframe").isVisible(), false);
    if (SHOTS && how.old) await page.screenshot({ path: path.join(SHOTS, "inside-refused.png") });
    // Somebody else's message does not pass for the ledger.
    await page.evaluate(() => postMessage({ ledger: "shown" }, "*"));
    await new Promise(r => setTimeout(r, 100));
    assert.equal(await page.locator(".live.shown").count(), 0);
    await page.context().close();
  }
  // The staff screen's own address, once one is approved (#394): a ledger built for it is shown there. The one in use now is not, and neither is it on a third site.
  const STAFF = "https://staff-home.example", made = execFileSync("python3", ["-c", "import sys; sys.path.insert(0, 'prototypes/live-ledger'); import build; print(build.board(site=sys.argv[1]))", STAFF], { cwd: path.join(__dirname, ".."), encoding: "utf8" });
  for (const [site, page_, shown] of [[STAFF, made, true], [STAFF, undefined, false], ["https://example.com", made, false]]) {
    const page = await start({ width: 900, height: 700 }, { site, page: page_ });
    await page.evaluate(() => { self.told = []; addEventListener("message", e => self.told.push(e.data)); });
    for (let i = 0; i < 50 && !ledger(page); i++) await new Promise(r => setTimeout(r, 100));
    await ledger(page).getByText(shown ? "닫은 동안 적은 요청" : "다른 사이트 안에서는 업무 현황을 보여 주지 않습니다").first().waitFor();
    await page.context().close();
  }
  // Another site that frames the ledger gets no work data.
  const page = await start({ width: 900, height: 700 }, { site: "https://example.com" });
  for (let i = 0; i < 50 && !ledger(page); i++) await new Promise(r => setTimeout(r, 100));
  await ledger(page).getByText("다른 사이트 안에서는 업무 현황을 보여 주지 않습니다").waitFor();
  assert.doesNotMatch(await ledger(page).evaluate(() => document.querySelector("main").innerHTML), /요청</);
  await page.context().close();
}

/** The board: who to call, how often the same came before, what solved it then, and the owner's list of 070 numbers (#402). */
async function board(tab, w) {
  const card = text => tab.locator("#open .card", { hasText: text }), again = async () => { await tab.click("#again"); await tab.waitForFunction(() => !document.getElementById("again").disabled); };
  await card("닫은 동안 적은 요청").waitFor();
  const [values, tabs, now] = [w.values, [...w.tabs], w.now];
  w.tabs[0] = { ...w.tabs[0], title: "26월 12월" }; // the slip that left a month out of the ledger and the alerts
  w.values = month(ask(1, "2026-12-03", "3층 락커 잠김", { done: "완료", note: "업체 031-000-0000\n비번: 0000\n<b>열쇠</b> 교체했습니다." }), ask(2, "2026-12-10", "락커 안 열림", { done: "완료" }),
    ask(3, "2026-12-20", "에어컨 <img src=x onerror=alert(1)>", { dept: "부서 나" }), ask(4, "2026-12-28", "락커 고장", { dept: "부서 가" }), ask(5, "2026-12-24", "화분 옮기기", { dept: "부서 다" }));
  await again();
  await card("락커 고장").waitFor();
  assert.deepEqual(await tab.$$eval("#open h3", all => all.map(x => x.textContent)), ["부서 가", "부서 다", "부서 나"]); // newest first, only what is open
  assert.deepEqual(await tab.$$eval("#open .card", all => all.map(x => x.className)), ["card s-new", "card s-wait", "card s-late"]);
  assert.match(await card("락커 고장").innerText(), /비슷한 의뢰 3번째[\s\S]*비밀번호[\s\S]*0000/);
  assert.equal(await card("락커 고장").locator('a[href="tel:0310000000"]').first().innerText(), "031-000-0000");
  assert.equal(await tab.locator("#open img, #open dd b b, #open dd > b:text-is('열쇠')").count(), 0); // the sheet's words stay words
  assert.match(await card("화분").innerText(), /처음 올라온 의뢰/);
  // The numbers are pasted once, kept by the script, and come with every reading.
  assert.match(await card("락커 고장").innerText(), /070 번호 미등록/);
  await tab.click("#bookName");
  await tab.fill("#bookText", "1000 070-0000-0001\n부서");
  await tab.click("#bookForm button");
  await tab.getByText("2번째 줄을 읽지 못해").waitFor();
  assert.equal(w.props.phones, undefined);
  await tab.fill("#bookText", "1000 070-0000-0001\n\n2000\t07000000002");
  await tab.click("#bookForm button");
  await tab.getByText("2개를 저장했습니다").waitFor();
  await card("락커 고장").locator('a[href="tel:070-0000-0001"]').waitFor();
  assert.deepEqual(JSON.parse(w.props.phones), { 1000: "070-0000-0001", 2000: "070-0000-0002" });
  for (const width of [344, 390, 734, 960, 1280]) {
    await tab.setViewportSize({ width, height: 844 });
    assert.ok(await tab.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `board ${width}`);
    if (SHOTS) await tab.screenshot({ path: path.join(SHOTS, `board-cards-${width}.png`), fullPage: true });
  }
  await tab.setViewportSize({ width: 1280, height: 900 });
  // The whole ledger and back. The board rests behind it and looks again when it returns.
  await (await whole(tab)).getByText("락커 고장").first().waitFor();
  assert.ok(await tab.evaluate(() => document.querySelector("main").inert));
  w.values.push(ask(6, "2026-12-28", "프린터 고장"));
  await tab.clock.runFor(30000);
  await tab.click("#back");
  await card("프린터 고장").waitFor();
  assert.equal(await tab.locator("iframe").count(), 0);
  // A passing fault keeps the cards, a lost right removes every word.
  w.broken = "Internal error";
  await again();
  await tab.getByText(/Internal error.*읽은 내용입니다/).waitFor();
  assert.equal(await tab.locator("#open .card").count(), 4);
  w.broken = "The caller does not have permission";
  await again();
  await tab.getByText(/시트를 읽지 못했습니다.*권한/).waitFor();
  assert.doesNotMatch(await tab.evaluate(() => document.querySelector("main").innerHTML + document.querySelector("footer").innerHTML), /락커|직원 A|0000-0001/);
  w.broken = null;
  Object.assign(w, { values, now }); w.tabs.splice(0, w.tabs.length, ...tabs);
  await again();
  await card("닫은 동안 적은 요청").waitFor();
}

(async () => {
  const w = world("2026-12-28T01:00:00Z"), browser = await chromium.launch(), problems = []; // Monday 10:00 in Korea
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "ko-KR", timezoneId: "Asia/Seoul", deviceScaleFactor: SHOTS ? 2 : 1 });
  w.tabs[0].title = "26년 12월";
  w.values = month(ask(1, "2026-12-01", "전구 교체"), ask(2, "2026-12-02", "프린터 고장", { done: "완료" }));
  w.run("doGet", {});
  w.run("register", w.device());
  w.run("start", w.run("inspect", "https://docs.google.com/spreadsheets/d/1234567890abcdefghijklmn/edit#gid=7"));
  w.pass(1);
  let calls = 0;
  await context.exposeFunction("server", (name, args) => { calls++; try { return { ok: w.run(name, ...args) }; } catch (e) { return { no: e.message }; } });
  const open = async query => {
    const page = await context.newPage();
    page.on("pageerror", e => problems.push(e.message));
    await page.clock.install({ time: new Date(w.now) });
    await page.addInitScript(() => {
      const runner = (ok, no) => new Proxy({}, { get: (_, name) => name === "withSuccessHandler" ? f => runner(f, no) : name === "withFailureHandler" ? f => runner(ok, f)
        : (...args) => { window.server(name, args).then(r => ("no" in r ? no(new Error(r.no)) : ok(r.ok))); } });
      window.google = { script: { run: runner() } };
    });
    await page.route("**/*", route => { const url = route.request().url(); return url.startsWith(APP) ? route.fulfill({ contentType: "text/html; charset=utf-8", body: w.code_("doGet")({ parameter: Object.fromEntries(new URL(url).searchParams) }).html }) : route.abort(); });
    await page.goto(APP + query);
    return page;
  };
  const listed = page => page.$$eval("#list tbody tr", all => all.map(r => r.cells[4].innerText.trim()));
  const pass = async (frame, minutes) => { for (let i = 0; i < minutes; i++) { w.pass(1); await frame.page().clock.runFor(60000); await new Promise(r => setTimeout(r, 120)); } };

  let page = await open("");
  await page.getByRole("link", { name: "업무 대장" }).click();
  await page.waitForURL(`${APP}?v=ledger`);
  page = await whole(page);
  await page.getByText("서버 자동 확인 마지막 성공").waitFor({ timeout: 5000 }).catch(async e => { throw new Error((await page.innerText("body")).slice(0, 500) + problems.join() + e.message); });
  assert.deepEqual(await listed(page), ["전구 교체", "프린터 고장"]);
  assert.equal(await page.locator("#requests").getAttribute("href"), APP);
  assert.match(await page.locator("#sheet").getAttribute("href"), /^https:\/\/docs\.google\.com\/spreadsheets\/d\/1234567890abcdefghijklmn\/edit$/);
  assert.match(await page.locator("#say").innerText(), /18시 전체 점검 .*2건 일치/);
  assert.equal(await page.locator("#say").getAttribute("class"), "");
  // Open: a colleague's change appears by itself, and an unchanged sheet is not drawn again.
  w.values.push(ask(3, "2026-12-28", "정수기 고장"));
  await pass(page, 2);
  await page.getByText("새 요청 1건").first().waitFor();
  assert.ok((await listed(page))[0].startsWith("정수기 고장"));
  await page.evaluate(() => { document.querySelector("#list table").dataset.same = "1"; });
  await pass(page, 2);
  assert.equal(await page.locator("#list table[data-same]").count(), 1);
  await page.page().close();

  // Closed, with nothing running but the script: it finds the change and says when.
  calls = 0;
  w.values[4][8] = "완료";
  w.now = Date.parse("2026-12-28T08:54:00Z");
  w.pass(1);
  w.values.push(ask(4, "2026-12-28", "닫은 동안 적은 요청"));
  w.pass(10);
  assert.equal(calls, 0);
  let tab = await open("?v=ledger");
  await board(tab, w);
  page = await whole(tab);
  await page.getByText("닫은 동안 적은 요청").waitFor();
  const said = await page.locator("#say").innerText();
  assert.match(said, /마지막으로 찾은 변경 12\. ?28\.?.* 18:00:00: 새 요청 1건 \(적은 뒤 길어도 5분 안에 찾음\)/);
  assert.match(said, /18시 전체 점검 .*18:00:00: 4건 일치/);
  for (const width of [344, 430, 690, 960, 1280]) for (const size of ["100%", "200%"]) {
    await tab.setViewportSize({ width, height: 844 });
    await page.evaluate(s => { document.documentElement.style.fontSize = s; document.body.style.fontSize = s === "100%" ? "" : "32px"; }, size);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${width} ${size}`);
  }
  await page.evaluate(() => { document.documentElement.style.fontSize = document.body.style.fontSize = ""; });
  if (SHOTS) { await tab.setViewportSize({ width: 1280, height: 900 }); await tab.screenshot({ path: path.join(SHOTS, "hosted-ledger.png") }); await tab.setViewportSize({ width: 390, height: 844 }); await tab.screenshot({ path: path.join(SHOTS, "hosted-phone.png") }); }
  // The checks stop: the page does not pass for current.
  w.run("stop");
  await page.getByRole("button", { name: "지금 확인" }).click();
  await page.getByText("서버 자동 확인이 꺼져 있습니다").waitFor();
  // A passing fault keeps the words, a lost right removes them.
  w.broken = "Internal error";
  await page.getByRole("button", { name: "지금 확인" }).click();
  await page.getByText(/Internal error.*읽은 내용입니다.*자동으로 다시/).waitFor();
  assert.equal((await listed(page)).length, 4);
  w.broken = "The caller does not have permission";
  await page.getByRole("button", { name: "지금 확인" }).click();
  await page.getByText(/시트를 읽지 못했습니다.*권한/).waitFor();
  assert.ok(await page.locator("#body2").isHidden());
  assert.doesNotMatch(await page.evaluate(() => document.querySelector("header").innerHTML + document.querySelector("main").innerHTML), /정수기|직원 A/);
  w.broken = null;
  await page.getByRole("button", { name: "지금 확인" }).click();
  await page.getByText("닫은 동안 적은 요청").waitFor();
  assert.deepEqual(problems, []);
  await tab.close();
  await inside(browser, w);
  await browser.close();
  console.log("ok");
})().catch(error => { console.error(error); process.exit(1); });
