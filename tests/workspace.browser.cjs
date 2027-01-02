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
const HUBS = { work: "status", projects: "status", lab: "manage", library: "manage" };
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png",
  ".webmanifest": "application/manifest+json", ".json": "application/json" };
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


// Exercise the writers only against local fixtures. Production always opens without examples.
async function withExamples(browser, url, options = {}) {
  return open(browser, url, options, true);
}
async function open(browser, url, options = {}, fixtures = false) {
  const context = await browser.newContext({ viewport: { width: 344, height: 882 }, locale: "ko-KR", ...options });

  if (fixtures) {
    await context.route("**/workspace/update.js", r => r.fulfill({ contentType: "text/javascript", body: "" }));
    await context.route("**/workspace/source.js", r => r.fulfill({ path: path.join(__dirname, "workspace-fixture.mjs"), contentType: "text/javascript" }));
    await context.route("**/workspace/app.js", r => r.fulfill({ contentType: "text/javascript",
      body: fs.readFileSync(path.join(DOCS, "workspace/app.js"), "utf8") + '\nimport {bind} from "./source.js"; bind(draw);' }));
  }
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
  const small = await page.$$eval("button, a, summary, select", all => all.filter(b => b.offsetParent || (b.closest(".tabs") && !document.querySelector(".whole"))) // the ledger hides the tabs
    .filter(b => !b.hidden && (b.getBoundingClientRect().height < 44 || b.getBoundingClientRect().width < 44)).map(b => b.textContent));
  assert.deepEqual(small, [], name);
  const cut = await page.$$eval(".tabs a, .item, .row, .views a, .button, .stages li, summary", all => all.filter(b => b.scrollWidth > b.clientWidth + 1).map(b => b.textContent));
  assert.deepEqual(cut, [], `${name}: text sticks out`);
}

/** The calendar, the cases and the requests show the same records, on a phone and with the keyboard. */
async function works(browser, url) {
  for (const [name, width, extra] of [["344", 344], ["1280", 1280], ["dark", 344, { colorScheme: "dark" }], ["large", 344]]) {
    const page = await withExamples(browser, url, { viewport: { width, height: 882 }, deviceScaleFactor: shots ? 2 : 1, ...extra });
    if (name === "large") await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
    for (const [view, hash] of Object.entries({ day: "work/2026-12-21", cases: "work/cases", case: "work/cases/w1", hold: "work/cases/w3",
      requests: "work/requests", project: "projects/j1", missing: "work/cases/none" })) {
      await page.evaluate(h => { location.hash = h; }, hash);
      await page.waitForFunction(() => document.querySelector("h2.title"));
      await page.waitForTimeout(100);
      await fits(page, `${name} ${view}`);
      if (shots) await page.screenshot({ path: `${shots}/${name}-${view}.png`, fullPage: true });
    }
    assert.deepEqual(page.problems, [], name);
    await page.context().close();
  }

  const page = await withExamples(browser, url);
  const go = async hash => { await page.evaluate(h => { location.hash = h; }, hash); await page.waitForTimeout(100); };
  const cell = day => page.locator(`td a[href="#work/${day}"]`);
  await go("work");
  assert.match(await page.textContent("#day"), /12월 26일.*오늘/);
  assert.match(await cell("2026-12-21").getAttribute("aria-label"), /12월 21일.*발생 1, 진행 1/);
  await cell("2026-12-21").focus();
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => /12월 21일/.test(document.activeElement.textContent) && document.activeElement.id === "day");
  assert.match(await page.textContent(".day"), /사진 요약: 수도꼭지 끝에 물방울/);
  assert.equal(await page.locator(".day .row").count(), 2);
  await page.click(".day .row >> nth=0");
  await page.waitForFunction(() => document.querySelector("h2.title").textContent === "공용 세면대 수도꼭지 고장");
  assert.match(await page.textContent("main"), /출처나 확인 날짜가 없어 확인 필요/);
  assert.equal(await page.locator("a[href^='tel:']").count(), 0);
  await page.goBack();
  await page.waitForSelector("table");

  // Another month and back to today.
  for (const [button, title] of [["다음 달", "2027년 1월"], ["이전 달", "2026년 12월"], ["이전 달", "2026년 11월"]]) {
    await page.click(`[aria-label="${button}"]`);
    await page.waitForFunction(t => document.getElementById("month").textContent === t, title);
  }
  assert.equal(await page.locator(".mark").count(), 4); // an empty month: only the legend
  await page.click(".bar >> text=오늘");
  await page.waitForFunction(() => /오늘/.test(document.getElementById("day").textContent));

  // One choice for the calendar and the list.
  await page.selectOption("[data-key=who]", "p2");
  assert.equal(await page.evaluate(() => document.activeElement.dataset.key), "who");
  assert.match(await cell("2026-12-21").getAttribute("aria-label"), /, 진행 1$/);
  await go("work/cases");
  assert.equal(await page.inputValue("[data-key=who]"), "p2");
  await page.selectOption("[data-key=who]", "");
  assert.match(await page.textContent("#total"), /안건 10건 \(자체 업무 8 · 협조 요청 2\)/);
  await page.selectOption("[data-key=origin]", "request");
  assert.equal(await page.locator(".list .row").count(), 2);
  await page.selectOption("[data-key=origin]", "");

  // Records that arrive change every view at once, and arriving twice changes nothing.
  await go("work/2026-12-30");
  assert.equal(await page.locator(".day .row").count(), 1);
  await page.click("#receive");
  const first = "예시 기록 5건: 새 안건 1, 기존 안건에 추가 1, 고침 1, 중복 제외 1, 확인이 필요해 넣지 않음 1";
  assert.equal(await page.textContent("#said"), first);
  assert.equal(await page.locator(".day .row").count(), 2);
  await go("work/2026-12-29");
  assert.equal(await page.locator(".day .row").count(), 0);
  await go("work/cases/w1");
  assert.match(await page.textContent("main"), /업체 방문 수리12월 30일/);
  await go("work/requests");
  assert.match(await page.textContent("#total"), /요청 2건 · 연결된 안건 3건/);
  await page.click("#receive");
  assert.match(await page.textContent("#said"), /새 안건 0, 기존 안건에 추가 0, 고침 0, 중복 제외 4/);
  await go("work/cases");
  assert.match(await page.textContent("#total"), /안건 11건/);
  await page.reload();
  await page.waitForSelector("#total");
  assert.match(await page.textContent("#total"), /안건 10건/); // nothing was kept
  await page.click("#sample");
  assert.match(await page.textContent("main"), /해당하는 안건이 없습니다/);
  assert.equal(await page.locator("#receive").isHidden(), true);
  assert.deepEqual(page.problems, []);
  await page.context().close();
}

/** One press anywhere opens the ledger alone inside this app (#358, #360, #394). claude.ai, which shows its chat beside it, is never asked. Made-up addresses only. */
async function alone(browser, url) {
  const BOARD = "https://claude.ai/artifact/SYNTHETICsynthetic1234", SHEET = `https://docs.google.com/spreadsheets/d/${"SYNTHETIC".repeat(4)}/edit`, APP = "https://script.google.com/macros/s/SYNTHETIC/exec", LEDGER = `${APP}?v=ledger`;
  const CARD = ".cards a:has-text('경영지원 업무현황')", both = { dashboard: BOARD, sheet: SHEET };
  const one = async (name, width) => {
    const start = async (links, door, { login = false, at = url, known = false } = {}) => {
      const page = await open(browser, url, { viewport: { width, height: 882 }, deviceScaleFactor: shots ? 2 : 1, ...(known ? { serviceWorkers: "block" } : {}) });
      if (known) await page.context().route("**/workspace/systems.js", route => route.fulfill({ contentType: "text/javascript", body: fs.readFileSync(path.join(DOCS, "workspace/systems.js"), "utf8").replace('const OWNER_APP = "";', `const OWNER_APP = "${APP}";`) }));
      await page.context().route("https://script.google.com/**", route => login ? route.fulfill({ status: 302, headers: { location: `https://accounts.google.com/signin?continue=${encodeURIComponent(route.request().url())}` } })
        : route.fulfill({ contentType: "text/html", body: "<title>ledger</title>" }));
      await page.clock.install();
      await page.context().route("https://accounts.google.com/**", route => route.fulfill({ contentType: "text/html", body: "<title>login</title>" }));
      await page.evaluate(([l, d]) => { if (l) localStorage.setItem("ab-workspace.links", JSON.stringify({ requests: l, more: [{ name: "가상 링크", url: "https://example.com/" }] })); return self.requestDoor.set(d); }, [links, door]);
      await page.goto("about:blank");
      await page.goto(at);
      await page.waitForSelector(CARD);
      return page;
    };
    const kept = page => page.evaluate(() => JSON.parse(localStorage.getItem("ab-workspace.links")));
    const end = async page => {
      assert.deepEqual(page.asked.filter(a => a.includes("claude.ai")), [], `${name}: Claude is never asked`);
      assert.equal(page.context().pages().length, 1, `${name}: no other window`);
      await page.context().close();
    };
    // Google does not let itself be shown inside here; hosted_ledger.browser.cjs has the case where it does.
    const waiting = async page => {
      await page.waitForSelector(".whole .waiting >> text=불러오는 중입니다");
      assert.equal(await page.locator("header, nav, footer").filter({ visible: true }).count(), 0, `${name}: nothing but the ledger`);
      assert.match(page.url(), /#ledger$/);
    };
    const refused = async page => {
      await waiting(page);
      await page.waitForTimeout(300);
      await page.clock.runFor(21000);
      await page.waitForSelector(".whole >> text=Google 로그인이 끝났거나");
      assert.match(page.url(), /#ledger$/, `${name}: nobody is sent to Google without a press`);
      await fits(page, `${name} refused`);
    };
    const home = async page => { await page.goBack(); await page.waitForSelector(CARD); assert.match(page.url(), /workspace\/(#home)?$/, name); };
    const google = async (page, want = u => u.href === LEDGER) => { await page.click("button:text-is('Google에서 로그인하고 열기')"); await page.waitForURL(want); };

    // The app itself knows it: a new device opens it with one press, registers nothing and is not asked to send it on. Another employee's device still does not show it.
    {
      const page = await start(null, "", { known: true });
      await page.click(CARD); await waiting(page); await home(page);
      assert.equal(await page.locator(".share-ledger").isVisible(), false);
      assert.equal(await kept(page), null);
      await page.evaluate(() => { location.hash = "#status"; });
      await page.waitForSelector(`.live iframe[src="${LEDGER}"]`, { state: "attached" });
      await page.evaluate(() => { localStorage.setItem("ab-workspace.other", "1"); location.hash = "#ledger"; });
      await page.getByText("다른 직원 계정이 로그인해서").first().waitFor();
      assert.equal(await page.locator("iframe").count(), 0);
      await end(page);
    }

    // Google's ledger is known: registered or kept by the alerts, with Claude's beside it or without.
    for (const [links, door] of [[{ ledger: LEDGER, ...both }, ""], [both, APP], [{}, APP], [{ ledger: LEDGER }, ""]]) {
      const page = await start(links, door), before = await kept(page);
      assert.equal(await page.getAttribute(CARD, "href"), "#ledger");
      await fits(page, `${name} home`);
      await page.click(CARD); await waiting(page); await home(page);
      await page.click(CARD); await refused(page);
      if (shots && links.ledger && links.dashboard) await page.screenshot({ path: `${shots}/${name}-refused.png` });
      await page.click("button:text-is('다시 시도')"); await waiting(page);
      await page.reload(); await waiting(page); await home(page);
      await page.click(CARD); await refused(page); // the second time in a row
      await home(page);
      await page.click(CARD); // from now on the next step is there at once, and the ledger is still tried
      await page.waitForSelector(".whole >> text=Google 로그인이 끝났거나");
      assert.equal(await page.getAttribute(".whole iframe", "src"), LEDGER);
      await google(page); await home(page);
      await page.clock.runFor(25 * 3600000); // a day later it waits again
      await page.click(CARD); await waiting(page); await home(page);
      assert.deepEqual(await kept(page), before, `${name}: what was registered stays`);
      await end(page);
    }
    // No connection: the reason at once, and the ledger by itself when the connection is back.
    {
      const page = await start({ ledger: LEDGER, ...both }, "");
      await page.context().setOffline(true);
      await page.click(CARD);
      await page.waitForSelector(".whole >> text=인터넷에 연결되어 있지 않아");
      assert.equal(await page.locator("button:text-is('Google에서 로그인하고 열기')").count(), 0);
      await fits(page, `${name} offline`);
      await page.context().setOffline(false);
      await waiting(page);
      assert.equal(await page.evaluate(() => localStorage.getItem("ab-workspace.frame")), null); // not a refusal
      await home(page);
      await end(page);
    }
    // A login that ran out: the login in this window, and back to where the ledger was opened.
    {
      const page = await start({ ledger: LEDGER }, "", { login: true });
      await page.click(CARD); await refused(page);
      await google(page, u => u.hostname === "accounts.google.com" && u.searchParams.get("continue") === LEDGER);
      await home(page);
      await end(page);
    }
    // Only Claude's is known, by hand or by a link sent before (#393), nothing at all, or something broken. This device CANNOT open the ledger yet: it says why and how the address gets here. Claude's address stays and is not opened.
    for (const [links, at] of [[both, url], [null, `${url}#board=artifact/SYNTHETICsynthetic1234`], [null, url], [{ dashboard: "https://claude.ai.example.com/artifact/SYNTHETIC123", sheet: SHEET }, url]]) {
      const page = await start(links, "", { at }), board = links === both || at !== url;
      assert.equal(await page.locator(".share-ledger").isVisible(), false);
      await page.click(CARD);
      await page.waitForSelector("text=이 기기에서는 아직 업무 대장을 열 수 없습니다");
      assert.equal(await page.locator(".connect textarea").isVisible(), false); // no field in the way
      assert.equal(await page.locator(".connect a[href*='claude.ai']").count(), 0);
      assert.equal(/Claude 대장의 주소만 있습니다/.test(await page.textContent(".connect")), board);
      await fits(page, `${name} connect`);
      if (shots && links === both) await page.screenshot({ path: `${shots}/${name}-connect.png`, fullPage: true });
      await page.click(".connect summary");
      await page.fill(".connect textarea", SHEET.replace("docs.", "docs.example."));
      await page.click(".connect button[type=submit]");
      assert.match(await page.textContent(".connect [role=status]"), /찾지 못했습니다/);
      const before = await kept(page);
      await page.fill(".connect textarea", BOARD);
      await page.click(".connect button[type=submit]");
      assert.match(await page.textContent(".connect [role=status]"), /대화창과 함께 열려/);
      assert.deepEqual(await kept(page), before);
      await page.fill(".connect textarea", `가상 주소: ${APP}`);
      await page.click(".connect button[type=submit]");
      await waiting(page); await home(page);
      await page.click(CARD); await waiting(page); await home(page); // again, without registering
      const now = (await kept(page)).requests;
      assert.equal(now.ledger, LEDGER);
      if (board) assert.equal(now.dashboard, BOARD);
      await end(page);
    }
    // One link for the owner's other device: one press there keeps the ledger, and opens it. Nothing to paste, and no second way through the home screen.
    {
      const page = await start({ ...both }, APP);
      await page.evaluate(() => { Object.defineProperty(navigator, "share", { configurable: true, value: async d => { self.sent = d.url; } }); });
      await page.click("text=내 다른 기기로 대장 보내기");
      await page.waitForSelector("text=본인에게만 보내세요");
      await fits(page, `${name} sent`);
      const link = await page.evaluate(() => self.sent);
      assert.equal(link, `${url}#ledger=${encodeURIComponent(LEDGER)}`, "the ledger and no other address");
      await end(page);
      const give = async (page, to) => { await page.goto("about:blank"); await page.goto(to); };
      for (const links of [null, both]) { // a new device, and one that has only other addresses: those stay as they are
        const other = await start(links, ""), before = await kept(other);
        await give(other, link);
        await other.waitForSelector("text=이 기기에서 업무 대장 열기");
        assert.equal(other.url(), `${url}#ledger`); // the address does not stay in the address bar
        assert.deepEqual(await kept(other), before, "nothing before the press");
        assert.equal(await other.locator("textarea, input, iframe").count(), 0);
        await fits(other, `${name} received`);
        if (shots && !links) await other.screenshot({ path: `${shots}/${name}-received.png` });
        await other.click("button:text-is('저장하고 대장 열기')"); await waiting(other);
        assert.deepEqual((await kept(other)).requests, { ...links, ledger: LEDGER });
        await give(other, link); await waiting(other); // the same link again: no press at all
        await give(other, url); await other.click(CARD); await waiting(other); await home(other);
        // Another ledger does not quietly take its place.
        await give(other, `${url}#ledger=${encodeURIComponent(LEDGER.replace("SYNTHETIC", "SYNTHETIC-2"))}`);
        await other.click("text=쓰던 대장 열기"); await waiting(other);
        assert.equal(await other.getAttribute(".whole iframe", "src"), LEDGER);
        assert.equal((await kept(other)).requests.ledger, LEDGER);
        await end(other);
      }
      for (const bad of [encodeURIComponent("https://example.com/macros/s/SYNTHETIC/exec"), encodeURIComponent(BOARD), "%E0%A4%A", ""]) {
        const other = await start(null, "");
        await give(other, `${url}#ledger=${bad}`);
        await other.waitForSelector("text=주소를 찾지 못했습니다. 보낸 기기에서");
        assert.equal(await kept(other), null);
        await end(other);
      }
    }
    // Somebody else signed in on this device: the owner's ledger is neither shown nor sent.
    {
      const page = await start({ ledger: LEDGER, ...both }, APP);
      await page.evaluate(() => localStorage.setItem("ab-workspace.other", "1"));
      await page.reload();
      await page.click(CARD);
      await page.waitForSelector("text=주인이 등록한 링크를 숨겼습니다");
      assert.equal(await page.locator("iframe, .share-ledger:visible").count(), 0);
      const before = await kept(page);
      await page.goto("about:blank"); await page.goto(`${url}#ledger=${encodeURIComponent(LEDGER.replace("SYNTHETIC", "SYNTHETIC-2"))}`); // nor replaced
      await page.waitForSelector("text=주인이 등록한 링크를 숨겼습니다");
      assert.deepEqual(await kept(page), before);
      await end(page);
    }
  };
  await Promise.all([["phone", 390], ["cover", 344], ["fold", 884], ["pc", 1280]].map(([name, width]) => one(name, width)));
  // The address of another of the owner's web apps has the same shape and is refused.
  const page = await open(browser, url);
  await page.evaluate(a => localStorage.setItem("ab-workspace.links", JSON.stringify({ schedule: { plan: a } })), APP);
  await page.click(CARD);
  await page.click(".connect summary");
  await page.fill(".connect textarea", APP);
  await page.click(".connect button[type=submit]");
  assert.match(await page.textContent(".connect [role=status]"), /공동 일정이나 개인 업무자료/);
  await page.context().close();
}

/** The work systems (#264), with made-up addresses only. */
async function opens(browser, url) {
  const SHEET = `https://docs.google.com/spreadsheets/d/${"SYNTHETIC".repeat(4)}/edit?gid=7#gid=7`, BOARD = "https://claude.ai/artifact/SYNTHETICsynthetic1234", APP = "https://script.google.com/macros/s/SYNTHETIC/exec", LEDGER = `${APP}?v=ledger`;
  for (const [name, width, extra] of [["344", 344], ["690", 690], ["1280", 1280], ["dark", 344, { colorScheme: "dark" }], ["large", 344]]) {
    const page = await open(browser, url, { viewport: { width, height: 882 }, deviceScaleFactor: shots ? 2 : 1, ...extra });
    if (name === "large") await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
    const kept = () => page.evaluate(() => localStorage.getItem("ab-workspace.links"));
    const shot = async state => { await fits(page, `${name} systems ${state}`); if (shots) await page.screenshot({ path: `${shots}/${name}-systems-${state}.png`, fullPage: true }); };
    const ready = page.locator(".launch a");
    // The ledger is shown inside as well (#277); that is checked in hosted_ledger.browser.cjs. Here Google answers with an empty page.
    await page.context().route("https://script.google.com/**", route => route.fulfill({ contentType: "text/html", body: "" }));
    await page.click('main a[href="#status"]');
    await page.waitForSelector(".system");
    assert.deepEqual(await page.locator(".tabs a").allTextContents(), ["홈"]);
    assert.ok((await page.locator(".system").boundingBox()).y < (await page.locator('main a[href="#work"]').boundingBox()).y, "the ledger, the dashboard and the sheet come first");
    assert.equal(await page.locator("#sample, #receive").count(), 0);
    assert.equal(await page.locator(".launch button:disabled").count(), 2);
    assert.match(await page.textContent(".notice"), /등록하지 않은 링크: 업무 대장 \(자동 확인\), 원본 업무 시트/);
    await shot("unset");
    if (width < 900) { // the tabs never cover the end of the page
      await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
      const [last, tabs] = [await page.locator("footer").boundingBox(), await page.locator(".tabs").boundingBox()];
      assert.ok(last.y + last.height <= tabs.y + 1, `${name}: covered`);
    }

    // Wrong addresses are refused and nothing is kept.
    await page.click("text=링크 등록");
    for (const wrong of ["http://claude.ai/artifact/SYNTHETIC123", "https://claude.ai.example.com/artifact/SYNTHETIC123", "javascript:alert(1)", SHEET, "글"]) {
      await page.fill("[data-link=dashboard]", wrong);
      await page.click("button[type=submit]");
      assert.match(await page.textContent("#wrong-dashboard"), /Claude 아티팩트 주소가 아닙니다/, wrong);
    }
    assert.equal(await kept(), null);
    await shot("wrong");

    // One paste fills all, whatever is around them. The ledger is a page of the request app, so that app's address is enough.
    await page.fill("[data-link=dashboard]", "");
    await page.fill("textarea", `원본: ${SHEET}\n대시보드(${BOARD}).\n${APP}`);
    assert.match(await page.textContent(".system [role=status]"), /찾은 주소: 업무 대장 \(자동 확인\), 관리 대시보드 \(Claude\), 원본 업무 시트/);
    await page.click("button[type=submit]");
    assert.equal(await ready.count(), 2); // Claude's address is kept, and no button opens it (#394)
    assert.equal(JSON.parse(await kept()).requests.dashboard, BOARD);
    assert.match(await page.textContent(".system"), /Claude 대장의 주소도 이 기기에 그대로 보관/);
    assert.equal(await page.evaluate(() => document.activeElement.textContent), "링크 수정·삭제");
    await page.reload();
    await page.waitForSelector(".launch a");
    assert.deepEqual(await ready.evaluateAll(all => all.map(a => [a.textContent, a.href, a.target, a.rel])),
      [["업무 대장 (자동 확인)", `${url}#ledger`, "", ""], ["원본 업무 시트 (Google Sheets)", SHEET, "_blank", "noopener noreferrer"]]);
    await shot("set");

    // The sheet opens its own new tab, without telling where it came from. The services are played here.
    const asked = [];
    await page.context().route(/^https:\/\/(docs\.google\.com|script\.google\.com|claude\.ai)\//, route => { asked.push(route.request()); return route.fulfill({ contentType: "text/html", body: "<title>played</title>" }); });
    for (const [i, address] of [SHEET].entries()) {
      const [tab] = await Promise.all([page.context().waitForEvent("page"), ready.nth(i + 1).click()]);
      await tab.waitForLoadState();
      assert.equal(tab.url(), address);
      assert.equal(await tab.evaluate(() => window.opener), null);
      await tab.close();
    }
    assert.deepEqual(asked.filter(r => r.isNavigationRequest() && r.headers()["sec-fetch-dest"] !== "iframe").map(r => r.headers().referer), [undefined]);
    assert.match(page.url(), /#status$/);

    // Change one, cancel, delete one, delete both.
    await page.click("text=링크 수정·삭제");
    await page.fill("[data-link=dashboard]", `${BOARD}9`);
    await page.click("text=취소");
    assert.equal(JSON.parse(await kept()).requests.dashboard, BOARD);
    await page.click("text=링크 수정·삭제");
    await page.fill("[data-link=dashboard]", `${BOARD}9`);
    await page.click("button[type=submit]");
    assert.equal(JSON.parse(await kept()).requests.dashboard, `${BOARD}9`);
    await page.click("text=링크 수정·삭제");
    await page.click('[aria-label="관리 대시보드 (Claude) 주소 지우기"]');
    await page.click("button[type=submit]");
    assert.deepEqual(await ready.allTextContents(), ["업무 대장 (자동 확인)", "원본 업무 시트 (Google Sheets)"]);
    await page.click("text=링크 수정·삭제");
    await page.fill("[data-link=sheet]", "");
    await page.fill("[data-link=ledger]", "");
    await page.keyboard.press("Enter");
    assert.equal(await page.locator(".launch button:disabled").count(), 2);
    assert.equal(await kept(), null);

    // What another app on this address wrote there is not trusted.
    for (const bad of ['{"requests":{"dashboard":"javascript:alert(1)","sheet":"https://example.com/"}}', "{", "null", "[]", '{"requests":null}']) {
      await page.evaluate(text => localStorage.setItem("ab-workspace.links", text), bad);
      await page.reload();
      await page.waitForSelector(".system");
      assert.equal(await ready.count(), 0, bad);
    }
    // A phone that gets the alerts opens the ledger without registering it (#271). What is kept there is checked as well.
    await page.evaluate(() => localStorage.clear());
    for (const [app, links] of [["https://example.com/macros/s/SYNTHETIC/exec", []], [APP, [["업무 대장 (자동 확인)", `${url}#ledger`]]]]) {
      await page.evaluate(a => self.requestDoor.set(a), app);
      await page.reload();
      await page.waitForSelector(".system");
      if (links.length) await page.waitForSelector(".launch a");
      await page.evaluate(() => self.requestDoor.get());
      assert.deepEqual(await ready.evaluateAll(all => all.map(a => [a.textContent, a.href])), links);
      assert.equal(await kept(), null);
    }
    assert.match(await page.textContent(".notice"), /등록하지 않은 링크: 원본/);
    await shot("phone");
    // The phone hands its address to the PC, where one paste is enough. No installation page on the way.
    const real = async () => { await page.goto(`${url}#work/requests`); await page.waitForSelector("text=실제 업무 요청 열기"); await page.evaluate(() => self.requestDoor.get()); return page.getAttribute("text=실제 업무 요청 열기", "href"); };
    assert.equal(await real(), APP);
    await page.goto(`${url}#systems`);
    await page.evaluate(() => { Object.defineProperty(navigator, "share", { configurable: true, value: async d => { self.sent = d.text; } }); });
    await page.click("text=다른 기기로 주소 보내기");
    await page.waitForFunction(() => /보냈습니다/.test(document.querySelector(".system [role=status]").textContent));
    const sent = await page.evaluate(() => self.sent);
    assert.ok(sent.startsWith(`업무 대장 (자동 확인): ${LEDGER}\n`));
    const link = sent.split("\n").at(-1);
    assert.equal(link, `${url}#add=${encodeURIComponent(LEDGER)}`);
    await page.evaluate(() => self.requestDoor.set("")); // from here on a PC, which got no alert
    assert.equal(await real(), "#systems");
    await page.click("text=실제 업무 요청 열기");
    await page.waitForSelector(".system");
    await page.reload();
    await page.click("text=링크 등록");
    await page.fill("textarea", sent);
    await page.click("button[type=submit]");
    assert.deepEqual(await ready.evaluateAll(all => all.map(a => a.href)), [`${url}#ledger`]);
    assert.equal(JSON.parse(await kept()).requests.ledger, LEDGER);
    assert.equal(await real(), APP);
    // Another device opens the link instead (#334). Nothing is kept before the person saves, what was there stays, and no server sees an address.
    const seen = [];
    page.on("request", r => seen.push(r.url()));
    const give = async text => { await page.goto("about:blank"); await page.goto(`${url}#add=${text}`); await page.waitForSelector(".system"); };
    await give(encodeURIComponent(`${BOARD}\n${SHEET}`));
    assert.match(page.url(), /#status$/);
    assert.match(await page.textContent(".system [role=status]"), /받은 주소: 관리 대시보드 \(Claude\), 원본 업무 시트 \(Google Sheets\)\..*저장을 누르세요/);
    assert.doesNotMatch(await kept(), /SYNTHETICsynthetic1234/);
    await shot("given");
    await page.click("button[type=submit]");
    assert.deepEqual(await ready.evaluateAll(all => all.map(a => a.href)), [`${url}#ledger`, SHEET]);
    assert.equal(JSON.parse(await kept()).requests.ledger, LEDGER);
    await page.waitForSelector(".system");
    await give(encodeURIComponent(BOARD));
    assert.match(await page.textContent(".system [role=status]"), /이미 등록되어 있습니다/);
    await give(encodeURIComponent(`${BOARD}9`)); // a different one says what it replaces, and can be refused
    assert.match(await page.textContent(".system [role=status]"), /있던 관리 대시보드 \(Claude\) 주소가 바뀝니다/);
    await page.click("text=취소");
    assert.equal(JSON.parse(await kept()).requests.dashboard, BOARD);
    for (const bad of [encodeURIComponent("https://example.com/artifact/SYNTHETIC123"), "%E0%A4%A", ""]) {
      await give(bad);
      assert.match(await page.textContent(".system [role=status]"), /쓸 수 있는 주소를 찾지 못했습니다/, bad);
      assert.equal(await ready.count(), 2);
    }
    assert.deepEqual(seen.filter(u => u.startsWith(url) && u.includes("SYNTHETIC")), []);
    await page.goto(`${url}#systems`);
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await page.waitForSelector(".system");
    // A browser that refuses to keep anything says so.
    await page.evaluate(() => { Storage.prototype.setItem = () => { throw new Error("full"); }; });
    await page.click("text=링크 등록");
    await page.fill("textarea", BOARD);
    await page.click("button[type=submit]");
    assert.match(await page.textContent(".system [role=status]"), /저장을 막아 등록하지 못했습니다/);
    assert.deepEqual(page.asked.filter(r => !r.startsWith(`GET ${url}`) && !/^GET https:\/\/(docs\.google\.com|script\.google\.com|claude\.ai)\//.test(r)), []);
    assert.deepEqual(page.problems, [], name);
    await page.context().close();
  }
}

/** The shared schedule's trial on the home screen (#274). In memory only. */
async function plans(browser, url) {
  for (const [name, width, extra] of [["344", 344], ["690", 690], ["1280", 1280], ["dark", 1280, { colorScheme: "dark" }], ["large", 344]]) {
    const page = await withExamples(browser, url, { viewport: { width, height: 882 }, deviceScaleFactor: shots ? 2 : 1, ...extra });
    if (name === "large") await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
    const shot = async state => { await fits(page, `${name} plan ${state}`); if (shots) await page.screenshot({ path: `${shots}/${name}-plan-${state}.png`, fullPage: state !== "form" }); };
    const cell = d => page.locator(`[data-day="${d}"]`), label = d => cell(d).getAttribute("aria-label"), said = () => page.textContent("#plan-said");
    assert.match(await label("2026-12-26"), /오늘, 진행 중 연말 행사 준비/);
    assert.match(await label("2026-12-29"), /예정 세면대 업체 방문 수리, 예정 비품 업체 미팅$/); // the case's own plan is not shown twice
    assert.match(await label("2026-12-30"), /안건 예정 비품 재고 알림 프로그램/);
    assert.match(await label("2026-12-22"), /취소 외부 교육/);
    assert.equal(await page.locator(".cell.today").count(), 1);
    if (width > 640) assert.match(await cell("2026-12-29").innerText(), /예정 10:00 세면대/);
    assert.match(await page.textContent(".legend"), /예정진행 중완료취소/);
    assert.match(await page.textContent(".soon"), /연말 행사 준비.*세면대 업체 방문 수리.*연차/);
    await shot("home");
    await cell("2026-12-24").click();
    assert.match(await page.textContent(".day"), /지난 예정, 확인 필요안내문 교체/);
    await page.click('[aria-label="다음 달"]');
    assert.equal(await page.textContent("#month"), "2027년 1월");
    await page.click(".planner .bar >> text=오늘");
    assert.match(await page.textContent("#day"), /12월 26일.*오늘/);
    await page.click("#agenda");
    assert.match(await page.textContent(".agenda"), /12월 8일.*완료소방 시설 점검.*12월 31일/);
    await shot("list");
    await page.click("#agenda");

    // Add with the form: what is wrong is said, nothing is kept until it is right.
    await cell("2026-12-28").click();
    await page.click("#new");
    await page.click("dialog [type=submit]");
    assert.match(await page.textContent("dialog .wrong"), /제목이 없습니다/);
    assert.equal(await page.evaluate(() => document.activeElement.maxLength), 100);
    await page.fill("dialog [maxlength='100'] >> nth=0", "<b>가상 점검</b>");
    await page.uncheck("dialog [type=checkbox]");
    await page.fill('[aria-label="종료 시각"]', "08:00");
    await page.click("dialog [type=submit]");
    assert.match(await page.textContent("dialog .wrong"), /종료가 시작보다/);
    await shot("form");
    await page.fill('[aria-label="종료 시각"]', "10:30");
    await page.click("dialog [type=submit]");
    await page.waitForFunction(() => !document.querySelector("dialog").open);
    assert.match(await said(), /저장했습니다: <b>가상 점검/);
    assert.equal(await page.locator(".planner b").count(), 0);
    assert.match(await label("2026-12-28"), /예정 <b>가상 점검/);
    // The same again is refused. Then done, corrected, its history, deleted.
    await page.click("#new");
    await page.fill("dialog [maxlength='100'] >> nth=0", "<b>가상 점검</b>");
    await page.uncheck("dialog [type=checkbox]");
    await page.fill('[aria-label="종료 시각"]', "10:30");
    await page.click("dialog [type=submit]");
    assert.match(await page.textContent("dialog .wrong"), /같은 일정이 이미 있습니다/);
    await page.click("dialog button >> text=취소");
    await page.click(".day >> text=<b>가상 점검");
    await page.click("dialog >> text=완료로");
    await page.waitForSelector("dialog >> text=완료 시각");
    await page.click("dialog >> text=고치기");
    await page.fill('[aria-label="종료 날짜"]', "2026-12-29");
    await page.click("dialog [type=submit]");
    await page.waitForFunction(() => !document.querySelector("dialog").open);
    assert.match(await label("2026-12-29"), /완료 <b>가상 점검/);
    await page.click(".day >> text=<b>가상 점검");
    await page.click("dialog summary");
    assert.match(await page.textContent("dialog .history"), /변경 이력 3건.*종료: 2026-12-28 10:30 → 2026-12-29 10:30.*상태: 예정 → 완료/);
    await shot("history");
    await page.click("dialog >> text=삭제");
    assert.match(await page.textContent("dialog"), /한 번 더 누르면/);
    await page.click("dialog >> text=정말 삭제");
    await page.waitForFunction(() => !document.querySelector("dialog").open);
    assert.match(await page.textContent("main"), /삭제한 일정 1건/);
    assert.doesNotMatch(await label("2026-12-29"), /가상 점검/);
    // Not mine: no buttons. The keyboard and Escape work.
    await cell("2026-12-08").focus();
    await page.keyboard.press("Enter");
    assert.equal(await page.evaluate(() => document.activeElement.id), "day");
    await page.click(".day >> text=소방 시설 점검");
    await page.keyboard.press("Escape");
    assert.equal(await page.locator("dialog[open]").count(), 0);
    await page.reload();
    await page.waitForSelector(".planner");
    assert.doesNotMatch(await label("2026-12-28"), /가상 점검/);
    assert.equal(await page.evaluate(() => localStorage.length), 0);
    assert.equal(await page.locator(".main-plan > .button[href='plan/']").count(), 1);
    assert.deepEqual(page.problems, [], name);
    await page.context().close();
  }
}

let copying = Promise.resolve();
/** What one copy button puts on the clipboard. All pages of a browser share it, so the parallel checks take turns. */
function copied(page, what) {
  const turn = copying.then(async () => {
    await page.evaluate(() => { document.getElementById("said").textContent = ""; }); // not the word of an earlier button
    await page.click(`[data-copy=${what}]`);
    await page.waitForFunction(() => /복사했습니다/.test(document.getElementById("said").textContent));
    return page.evaluate(() => navigator.clipboard.readText());
  });
  copying = turn.catch(() => {});
  return turn;
}

/** 경영지원 통합관리 and the setup page, with made-up addresses. */
async function manages(browser, url) {
  const APP = "https://script.google.com/macros/s/SYNTHETIC/exec";
  for (const [name, width] of [["344", 344], ["1280", 1280], ["large", 344]]) {
    const page = await open(browser, url, { viewport: { width, height: 882 }, deviceScaleFactor: shots ? 2 : 1, permissions: site ? [] : ["clipboard-read", "clipboard-write"] });
    if (name === "large") await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
    await page.click("main a[href='#manage']");
    assert.match(await page.textContent(".more-links"), /내선번호대장미등록/);
    await fits(page, `${name} manage`);
    if (shots) await page.screenshot({ path: `${shots}/${name}-manage.png`, fullPage: true });
    await page.click('[aria-label="내선번호대장 등록"]');
    for (const bad of ["javascript:alert(1)", "http://example.com/", "https://a:b@example.com/", ""]) {
      await page.fill("[inputmode=url]", bad);
      await page.click("[type=submit]");
      assert.match(await page.textContent(".more-links [role=status]"), /https로 시작하는/, bad);
    }
    await page.fill("[inputmode=url]", "https://example.com/ext");
    await page.click("[type=submit]");
    assert.deepEqual(await page.$$eval(".more-links a", all => all.map(a => [a.textContent, a.href, a.target, a.rel])), [["내선번호대장example.com", "https://example.com/ext", "_blank", "noopener noreferrer"]]);
    await page.click("text=다른 링크 추가");
    await page.fill(".more-links [maxlength='40']", "내선번호대장");
    await page.fill("[inputmode=url]", "https://example.com/2");
    await page.click("[type=submit]");
    assert.match(await page.textContent(".more-links [role=status]"), /같은 이름/);
    await page.click(".more-links >> text=취소");
    await fits(page, `${name} manage set`);
    await page.goto(`${url}records/`);
    await page.waitForSelector(".system");
    assert.match(await page.textContent("main"), /노트북\(PC\)에서만/);
    assert.match(await page.textContent("main h3 >> nth=1"), /하던 설치가 있는지/); // before the steps that make a new script (#316)
    if (name === "large") await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
    await fits(page, `${name} records setup`);
    if (shots) await page.screenshot({ path: `${shots}/${name}-records-setup.png`, fullPage: true });
    if (!site) assert.match(await copied(page, "project"), /17번 방법.*업무 저장/s);
    await page.goto(`${url}plan/`);
    await page.waitForSelector(".system");
    if (name === "large") await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
    await fits(page, `${name} setup`);
    if (shots) await page.screenshot({ path: `${shots}/${name}-setup.png`, fullPage: true });
    if (!site) {
      assert.match(await copied(page, "manifest"), /USER_ACCESSING/);
      assert.equal(await copied(page, "address"), "https://script.new");
    }
    await page.click("text=링크 등록");
    await page.fill("[data-link=plan]", APP);
    await page.click("button[type=submit]");
    await page.goto(url);
    await page.waitForSelector(".planner");
    assert.equal(await page.getAttribute("text=실제 공동 일정 열기", "href"), APP);
    // Neither kind of link removes the other.
    await page.goto(`${url}#manage`);
    await page.click('[aria-label="내선번호대장 고치기"]');
    await page.click(".more-links >> text=지우기");
    assert.equal(await page.locator(".more-links a").count(), 0);
    assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem("ab-workspace.links"))), { schedule: { plan: APP } });
    assert.deepEqual(page.problems, [], name);
    await page.context().close();
  }
}

/** The personal work records by day (#281): from the menu and from the calendar, with made-up records. */
async function records(browser, url) {
  const APP = "https://script.google.com/macros/s/SYNTHETIC/exec";
  for (const [name, width, extra] of [["344", 344], ["1280", 1280], ["dark", 344, { colorScheme: "dark" }], ["large", 344]]) {
    const page = await withExamples(browser, url, { viewport: { width, height: 882 }, deviceScaleFactor: shots ? 2 : 1, permissions: site ? [] : ["clipboard-read", "clipboard-write"], ...extra });
    if (name === "large") await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
    const day = () => page.textContent(".records .day"), label = d => page.getAttribute(`[data-day="${d}"]`, "aria-label");
    await page.click("main a[href='#manage']");
    await page.click("main .list a[href='#records']");
    await page.waitForSelector(".records");
    assert.deepEqual(await page.locator(".tabs a").allTextContents(), ["홈"]);
    for (const [d, want] of [["2026-12-19", "업무 없음"], ["2026-12-20", "수집 안 됨"], ["2026-12-21", "검색 범위 수집, 자료 7건"], ["2026-12-23", "수집 실패"], ["2026-12-24", "일부만 수집, 자료 2건"], ["2026-12-26", "기록 없음"]]) assert.ok((await label(d)).endsWith(want), `${d} ${want}`);
    assert.equal(await page.isDisabled('[data-day="2026-12-27"]'), true);
    assert.match(await page.textContent(".records .notice"), /수집하지 않은 날 1일/);
    await fits(page, `${name} records`);
    // A date typed as the person says it. The address follows, so that it can be opened again.
    await page.fill(".records [placeholder^='12/21']", "12/32");
    await page.click(".records >> text=보기");
    assert.match(await page.textContent(".records [role=alert]"), /12\/21처럼/);
    await page.fill(".records [placeholder^='12/21']", "12/21");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => /12월 21일/.test(document.activeElement.textContent));
    assert.match(page.url(), /#records\/2026-12-21$/);
    assert.match(await day(), /대화 원문 대조확인 못 함.*개인 대화 5건, 민감정보 1건/);
    assert.match(await day(), /저장 7건 · 달력 등록 1건 · 남은 할 일 1건 · 확인 필요 0건.*업무 통화: 검색 범위 수집.*업무 대화 2건.*업무 검색 1건.*조치 1건.*기억할 것 1건.*요청·할 일 1건.*일정 1건/);
    for (const s of await page.$$(".records .day > .list > li > details > summary")) await s.click();
    assert.match(await day(), /상태: 완료 → 진행 중/);
    await fits(page, `${name} records day`);
    if (shots) await page.screenshot({ path: `${shots}/${name}-records.png`, fullPage: true });
    // Correct one, then take one out. What stays open stays open.
    await page.click(".day li:has(strong:text-is('수도꼭지 패킹 교체')) >> text=고치기");
    await page.selectOption("dialog select >> nth=0", "done");
    await fits(page, `${name} records form`);
    if (shots) await page.screenshot({ path: `${shots}/${name}-records-form.png` });
    await page.click("dialog [type=submit]");
    await page.waitForFunction(() => !document.querySelector(".records dialog").open);
    assert.match(await page.textContent("#rec-said"), /고쳤습니다/);
    assert.match(await page.textContent(".day li:has(strong:text-is('수도꼭지 패킹 교체'))"), /완료 .*확인.*상태: 진행 중 → 완료/);
    await page.click(".day li:has(strong:text-is('수도꼭지 패킹 규격')) >> text=고치기");
    await page.click("dialog >> text=삭제");
    await page.click("dialog >> text=정말 삭제");
    await page.waitForFunction(() => !document.querySelector(".records dialog").open);
    assert.match(await label("2026-12-21"), /자료 6건/);
    // What is left to do, from every day. The schedule moved on the next day is one.
    await page.click(".records >> text=남은 할 일과 일정");
    assert.match(await page.textContent(".records .day"), /남은 할 일과 일정 3건/);
    assert.equal(await page.locator(".records .day strong:text-is('수리 업체 방문')").count(), 1); // told on two days and moved: one matter (#373)
    await page.click(".records >> text=달력으로 돌아가기");
    // Every day at once, narrower, and back to one day.
    await page.locator("[type=search]").pressSequentially("가상");
    assert.equal(await page.inputValue("[type=search]"), "가상");
    assert.match(await page.textContent("#found"), /찾은 자료 11건/);
    await page.click(".records summary >> text=좁히기");
    await page.selectOption("[data-find=topic]", "문서");
    assert.match(await page.textContent("#found"), /찾은 자료 2건/);
    await fits(page, `${name} records search`);
    await page.click(".records .day summary >> nth=0");
    await page.click("text=이 날 보기");
    assert.match(await page.textContent("#day"), /12월 22일/);
    assert.equal(await page.inputValue("[type=search]"), "");
    // From the schedule's calendar to the same day.
    await page.goto(`${url}#home`);
    await page.waitForSelector(".planner .month");
    // The settled schedule is on the shared calendar by itself, once, on the day it was moved to.
    assert.match(await label("2026-12-30"), /예정 수리 업체 방문/);
    assert.doesNotMatch(await label("2026-12-29"), /수리 업체 방문/);
    await page.click('[data-day="2026-12-24"]');
    await page.click("text=이 날의 개인 업무자료");
    await page.waitForSelector(".records");
    assert.match(await page.textContent("#day"), /12월 24일/);
    // The setup page, and the owner's own app once its address is on this device.
    await page.click("text=실제 자료 준비하기");
    await page.waitForSelector(".system");
    if (name === "large") await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
    await fits(page, `${name} records setup`);
    if (!site) for (const [what, want] of [["manifest", /MYSELF/], ["chat", /12\/21처럼/], ["daily", /오전 7시/], ["code", /function recordRead/]]) {
      assert.match(await copied(page, what), want);
    }
    await page.click("text=링크 등록");
    await page.fill("[data-link=days]", `${APP}?x=1`);
    await page.click("button[type=submit]");
    await page.goto(`${url}#records/2026-12-22`);
    await page.waitForSelector(".records");
    assert.equal(await page.getAttribute("text=이 날의 실제 자료 열기", "href"), `${APP}?d=2026-12-22`);
    assert.equal(await page.locator("text=실제 자료 준비하기").count(), 0);
    assert.deepEqual(page.problems, [], name);
    await page.context().close();
  }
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
    assert.deepEqual(await page.locator(".tabs a").allTextContents(), ["홈"]);
    assert.equal(await page.locator("#new, .chip, #sample, #receive").count(), 0);
    assert.doesNotMatch(await page.textContent("main"), /소방 시설 점검|연말 행사 준비|예시 일정/);
    page.problems.length = 0;
    await fits(page, `${name} home`);
    assert.equal(await page.textContent("h2.title"), "함께 만드는 더 나은 업무.");
    assert.equal(await page.textContent(".eyebrow"), SUBTITLE);
    // The two menus come first, side by side and whole on the first screen. The calendar is right below and as wide as both (#277).
    const box = async s => page.locator(s).boundingBox(), cal = await box(".planner .month"), menus = await page.$$eval(".cards .item", all => all.map(b => { const r = b.getBoundingClientRect(); return { x: r.x, y: r.y, right: r.right, bottom: r.bottom }; }));
    assert.equal(menus.length, 3);
    // Then 이과장, a whole row under both (#392). `bottom`: where the calendar follows.
    const [left, right, own] = menus, under = Math.max(left.bottom, right.bottom), bottom = own.bottom;
    assert.ok(own.y >= under && own.y - under <= 24 && own.x === left.x && Math.abs(own.right - (name === "large" ? left : right).right) < 1, `${name}: 이과장 under the two menus`);
    if (name === "large") assert.ok(left.bottom < right.y, "200% text: one under the other, so that no name is broken");
    else {
      assert.ok(left.y === right.y && left.right < right.x && Math.abs((left.right - left.x) - (right.right - right.x)) < 1, `${name}: side by side and the same size`);
      assert.ok(left.y < height / 4 && bottom < height / 2, `${name}: the menus are at the top, ${left.y} to ${bottom}`);
      assert.ok(cal.y + 200 < height, `${name}: the calendar starts on the first screen`);
    }
    assert.ok(cal.y >= bottom && cal.y - bottom <= 24, `${name}: the calendar right below`);
    assert.ok(Math.abs(cal.x - left.x) < 1 && Math.abs(cal.x + cal.width - (name === "large" ? left : right).right) < 1, `${name}: the calendar has the whole width`);
    // Each name is large, and is broken only between its words.
    const names = await page.$$eval(".cards strong", all => all.map(b => { const s = getComputedStyle(b), r = document.createRange(); r.selectNodeContents(b); return { size: parseFloat(s.fontSize), lines: new Set([...r.getClientRects()].map(c => Math.round(c.y))).size }; }));
    assert.ok(names.every(n => n.size >= 20 && n.lines <= 2), `${name}: ${JSON.stringify(names)}`);
    const logo = await page.$eval(".brand img", i => [i.naturalWidth, i.naturalHeight, i.width, i.height]);
    assert.deepEqual(logo, [192, 192, 44, 44]);
    if (shots) await page.screenshot({ path: `${shots}/${name}-home.png` });
    for (const [id, title] of Object.entries(AREAS)) {
      await page.goto(`${url}#home`);
      await page.click(`main a[href="#${HUBS[id]}"]`);
      await page.click(`main .list a[href="#${id}"]`);
      await page.waitForFunction(t => document.querySelector("h2.title").textContent === t, title);
    assert.deepEqual(await page.locator(".tabs a").allTextContents(), ["홈"]);
      for (const s of await page.$$("summary")) await s.click();
      await fits(page, `${name} ${id}`);
      if (shots) await page.screenshot({ path: `${shots}/${name}-${id}.png` });
      assert.equal(await page.locator("input, textarea, form, [contenteditable]").count(), 0);
      assert.doesNotMatch(await page.textContent("footer"), /예시/);
      if (width < 900) { // the tabs never cover the last button
        await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
        const [last, tabs] = [await page.locator("footer").boundingBox(), await page.locator(".tabs").boundingBox()];
        assert.ok(last.y + last.height <= tabs.y, `${name} ${id}: covered`);
      }
    }
    assert.deepEqual(page.problems, [], name);
    await page.context().close();
  }

  await Promise.all([opens(browser, url), alone(browser, url), manages(browser, url)]);

  if (!site) await Promise.all([works(browser, url), plans(browser, url), records(browser, url)]);
  // Tabs, the back button, the keyboard and the empty state.
  const page = await open(browser, url);
  await page.click("main a[href='#manage']");
  await page.click("main a[href='#lab']");
  await page.click(".up");
  await page.waitForSelector(".more-links");
  await page.goBack();
  await page.waitForSelector(".empty");
  assert.match(await page.textContent(".empty"), /승인된 사례가 없습니다/);
  await fits(page, "empty");
  await page.click(".tabs a");
  await page.click('main a[href="#status"]');
  await page.waitForSelector(".system");
  await page.waitForFunction(async () => (await indexedDB.databases()).length);
  await page.goto(url + "#records/2026-12-24");
  await page.waitForSelector('main a[href="records/"]');
  assert.doesNotMatch(await page.textContent("main"), /예시|수리 업체/);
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
    (await indexedDB.databases()).map(d => d.name), await self.requestDoor.get() ?? null, document.cookie])), '[{},{},["ab-requests"],null,""]'); // the store is opened to look, and is empty

  // Offline, every area opens.
  await page.context().setOffline(true);
  await page.goto(url);
  await page.reload();
  for (const [id, title] of Object.entries(AREAS)) {
    await page.click(".tabs a");
    await page.click(`main a[href='#${HUBS[id]}']`);
    await page.click(`main .list a[href='#${id}']`);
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
