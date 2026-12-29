// Real-browser checks of docs/life-solver, served under the same path as GitHub Pages. Every case is made up.
// Run by tests/test_life_solver.py. SHOTS=<directory> also saves screenshots. SITE=<url> checks a deployed copy instead.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { chromium } = require("playwright");

const DOCS = path.join(__dirname, "..", "docs"), BASE = "/AB-Management-Test/", PASS = "made up passphrase";
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".webmanifest": "application/manifest+json", ".json": "application/json" };
const shots = process.env.SHOTS, site = process.env.SITE;
const PNG = fs.readFileSync(path.join(DOCS, "life-solver/icons/life-1-192.png"));

const server = http.createServer((request, reply) => {
  let name = decodeURIComponent(request.url.split("?")[0]);
  if (name.endsWith("/")) name += "index.html";
  const file = path.join(DOCS, name.slice(BASE.length));
  if (!name.startsWith(BASE) || !file.startsWith(DOCS) || !fs.existsSync(file)) return reply.writeHead(404).end();
  reply.writeHead(200, { "Content-Type": TYPES[path.extname(file)], "Cache-Control": "max-age=600" });
  reply.end(fs.readFileSync(file));
});

function watch(context) {
  context.setDefaultTimeout(10_000);
  context.asked = [];
  context.on("request", r => context.asked.push(r.url()));
}
async function start(context, url) {
  const page = await context.newPage();
  page.problems = [];
  page.on("pageerror", e => page.problems.push(e.message));
  page.on("console", m => page.problems.push(m.text()));
  await page.goto(url);
  await page.waitForSelector("#setup, #unlock");
  return page;
}
const fresh = async (browser, url, options = {}) => {
  const context = await browser.newContext({ viewport: { width: 344, height: 882 }, locale: "ko-KR", ...options });
  watch(context);
  return start(context, url);
};
async function setup(page) {
  await page.fill("#setup [name=pass]", PASS);
  await page.fill("#setup [name=same]", PASS);
  await page.click("#setup button");
  await page.waitForSelector(".counts");
}
async function unlock(page, pass = PASS) {
  await page.fill("#unlock [name=pass]", pass);
  await page.click("#unlock button");
}
const go = (page, hash) => page.evaluate(h => { location.hash = h; }, hash);
const title = (page, text) => page.waitForFunction(t => document.querySelector("h2.title")?.textContent === t, text);
const said = (page, text) => page.waitForFunction(t => !document.getElementById("said").hidden && document.getElementById("said").textContent.includes(t), text);
async function register(page, { title: name, details = "지어낸 사례", category = "home", due, priority }, force) {
  await go(page, "new");
  await page.waitForSelector("#new");
  await page.fill("#new [name=title]", name);
  await page.fill("#new [name=details]", details);
  await page.selectOption("#new [name=category]", category);
  if (due) await page.fill("#new [name=due]", due);
  if (priority) await page.selectOption("#new [name=priority]", priority);
  await page.click("#new > .main");
  if (force) await page.click("#new > .main");
  await title(page, name);
}
const answer = (request, more = {}) => "정리했습니다.\n```json\n" + JSON.stringify({ life_solver: 1, kind: "answer", request, source: "시험 AI", summary: "지어낸 조사 결과",
  evidence: [{ title: "지어낸 출처", url: "https://example.com/source" }],
  options: [{ name: "직접 고치기", cost: { min: 5000, max: 10000, currency: "KRW" }, time: "1시간", pros: ["싸다"], cons: ["다시 생길 수 있다"] },
    { name: "업체 부르기", cost: null, time: "2일", pros: ["확실하다"], cons: ["비싸다"] }],
  recommended: "직접 고치기", next: "먼저 원인 확인", scripts: [{ kind: "sms", to: "관리실", text: "점검을 부탁드립니다." }],
  checklist: ["원인 확인", "준비물 사기"], questions: ["언제부터인가요?"], uncertain: ["정확한 비용"], expert: false, ...more }) + "\n```";
async function ask(page, question, more) {
  await page.fill("#ask [name=question]", question);
  await page.click("#ask button");
  await page.waitForSelector("[data-request]");
  const id = await page.getAttribute("[data-request]", "data-request");
  assert.ok((await page.inputValue(".request")).includes(id));
  if (more === false) return id;
  await page.fill(".reply [name=answer]", answer(id, more));
  await page.click(".reply .main");
  await page.waitForSelector("[data-request]", { state: "detached" });
  return id;
}
async function finish(page, evidence) {
  await page.click("[data-name=finish] summary");
  await page.fill("#finish [name=evidence]", evidence);
  await page.click("#finish .main");
  await page.waitForSelector("text=해결한 방법");
}
async function fits(page, name) {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth) <= 0, `${name}: too wide`);
  const small = await page.$$eval("button, a, summary, select, input, textarea", all => all.filter(b => b.offsetParent || b.closest(".tabs:not([hidden])"))
    .map(b => b.type === "checkbox" ? b.closest("label") : b)
    .filter(b => b.getBoundingClientRect().height < 43.9 || b.getBoundingClientRect().width < 43.9).map(b => b.outerHTML.slice(0, 120)));
  assert.deepEqual(small, [], name);
  const cut = await page.$$eval(".tabs a, .item, button, summary, dd, .badge", all => all.filter(b => b.scrollWidth > b.clientWidth + 1 && b.clientWidth).map(b => b.textContent));
  assert.deepEqual(cut, [], `${name}: text sticks out`);
}
const stored = page => page.evaluate(async () => {
  const db = await new Promise((yes, no) => { const r = indexedDB.open("life-solver"); r.onsuccess = () => yes(r.result); r.onerror = no; });
  const all = await new Promise(yes => { const r = db.transaction("sealed").objectStore("sealed").getAll(); r.onsuccess = () => yes(r.result); });
  db.close();
  const text = all.map(x => new TextDecoder("utf-8").decode(x.data ?? x.salt)).join("");
  return { count: all.length, text: text + JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.cookie]) };
});

const checks = {
  /** Four made-up lives of a problem: register, research, options, a further question, action, done, found again, back again. */
  async story(browser, url) {
    const page = await fresh(browser, url);
    await setup(page);
    for (const [name, category] of [["거실 장판 들뜸", "home"], ["저녁마다 인터넷 끊김", "telecom"], ["관리비가 두 배로 나옴", "bill"], ["다음 달 이사 준비", "move"]]) {
      await register(page, { title: name, category });
      await ask(page, "");
      const text = await page.textContent("main");
      for (const seen of ["먼저 원인 확인", "₩5,000 ~ ₩10,000", "미확인", "시험 AI의 추천", "점검을 부탁드립니다.", "언제부터인가요?", "정확한 비용", "지어낸 출처"]) assert.ok(text.includes(seen), seen);
      assert.equal(await page.locator(".sources a").getAttribute("rel"), "noopener noreferrer");
      assert.equal(await page.locator("a[href^='tel:'], a[href^='sms:']").count(), 0);
      await ask(page, "비용을 더 줄일 수 있나요?", { summary: "두 번째 답", next: "준비물 사기" });
      assert.equal(await page.locator(".checks li").count(), 2);
      await page.click("text=해결 시작");
      await page.waitForSelector("text=대기로 되돌리기");
      const box = await page.$(".checks input >> nth=0");
      await box.click();
      await page.waitForFunction(old => !old.isConnected, box); // checked at once, but the screen is drawn again only after the save
      await page.waitForSelector(".checks input:checked");
      await finish(page, `${name} 해결을 확인함`);
    }
    await go(page, "archive");
    await title(page, "아카이브");
    assert.equal(await page.locator("#result .item").count(), 4);
    await page.fill("input[type=search]", "인터넷 확인함");
    assert.equal(await page.locator("#result .item").count(), 1);
    await page.click("#result .item");
    await page.click("text=재발: 다시 시작");
    await page.waitForSelector("text=재발 1번");
    // The same trouble again: the earlier record is offered before a second one is made.
    await go(page, "new");
    await page.fill("#new [name=title]", "장판이 또 들떴어요");
    await page.click("#new > .main");
    assert.match(await page.textContent("#same"), /비슷한 문제가 이미.*거실 장판 들뜸/s);
    await page.click("#same .item");
    await title(page, "거실 장판 들뜸");
    await go(page, "home");
    await page.waitForSelector(".counts");
    assert.deepEqual(await page.locator(".counts b").allTextContents(), ["0", "1", "3"]);
    assert.deepEqual(page.problems, []);
    assert.deepEqual(page.context().asked.filter(u => !u.startsWith(url)), []);
    assert.deepEqual(await page.evaluate(() => Promise.all(["https://example.com/", "./"].map(u => fetch(u).then(() => "sent", () => "blocked")))), ["blocked", "blocked"]);
  },

  /** Broken, foreign and repeated answers. */
  async recovery(browser, url) {
    const page = await fresh(browser, url);
    await setup(page);
    await register(page, { title: "가상 문제" });
    const id = await ask(page, "질문", false), good = answer(id);
    const reply = async text => { await page.fill(".reply [name=answer]", text); await page.click(".reply .main"); };
    await reply(good.slice(0, 200));
    await said(page, "반영하지 않았습니다");
    await page.waitForSelector("text=답을 읽지 못함");
    assert.equal(await page.inputValue(".reply [name=answer]"), good.slice(0, 200)); // not lost
    assert.match(await page.inputValue(".request"), /방금 답을 앱이 읽지 못했습니다/);
    await reply(answer("LS-BBBBBBBBBBBB"));
    await said(page, "요청 번호가 없거나 다릅니다");
    await page.reload(); // the failed request is still there after a restart
    await unlock(page);
    await page.waitForSelector("text=답을 읽지 못함");
    await reply(good);
    await page.waitForSelector("text=조사와 방법");
    await ask(page, "두 번째", false);
    await reply(good);
    await said(page, "이미 반영한 답");
    assert.equal(await page.locator("text=답을 읽지 못함").count(), 0);
    await page.click("text=요청 취소");
    await page.waitForSelector("[data-request]", { state: "detached" });
    // By voice through an AI app, and the words as spoken without consent
    await go(page, "new/voice");
    await page.fill("#bring [name=answer]", JSON.stringify({ life_solver: 1, kind: "new", title: "말로 등록", details: "정리한 상황", original: "비밀스러운 말", category: "bill", due: "2027-01-05" }));
    await page.click("#bring button");
    await page.waitForFunction(() => document.querySelector("#new [name=title]")?.value === "말로 등록");
    assert.equal(await page.inputValue("#new [name=due]"), "2027-01-05");
    await page.click("#new > .main");
    await title(page, "말로 등록");
    await page.click("[data-name=about] summary");
    assert.match(await page.textContent("[data-name=about]"), /원문은 보관하지 않았습니다/);
    assert.deepEqual(page.problems, []);
  },

  /** What leaves the app: the share button gives exactly the text on the screen, and photos lose what the camera wrote. */
  async leaving(browser, url) {
    const context = await browser.newContext({ viewport: { width: 344, height: 882 }, locale: "ko-KR" });
    watch(context);
    await context.addInitScript(() => { navigator.share = async data => { window.shared = data; }; });
    const page = await start(context, url);
    await setup(page);
    await register(page, { title: "가상 문제", details: "연락처 010-1234-5678" });
    await ask(page, "질문", false);
    const edited = (await page.inputValue(".request")).replace("가상 문제", "고친 제목");
    assert.ok(!edited.includes("1234"));
    await page.fill(".request", edited);
    await page.click("text=AI 앱으로 보내기");
    assert.deepEqual(await page.evaluate(() => window.shared), { text: edited });
    const [before, after, type] = await page.evaluate(async () => {
      const canvas = Object.assign(document.createElement("canvas"), { width: 2000, height: 1000 });
      canvas.getContext("2d");
      const plain = new Uint8Array(await (await new Promise(done => canvas.toBlob(done, "image/jpeg"))).arrayBuffer());
      const place = new TextEncoder().encode("Exif\0\0GPS-PLACE");
      const file = new Blob([plain.slice(0, 2), new Uint8Array([0xff, 0xe1, 0, place.length + 2]), place, plain.slice(2)], { type: "image/jpeg" });
      const { shrink } = await import("./ui.js");
      const small = await shrink(file), has = async b => new TextDecoder("latin1").decode(await b.arrayBuffer()).includes("GPS-PLACE");
      return [await has(file), await has(small), (await createImageBitmap(small)).width];
    });
    assert.deepEqual([before, after, type], [true, false, 1600]);
  },

  /** Years of use: a thousand problems still open, search and save quickly. */
  async growth(browser, url) {
    const page = await fresh(browser, url);
    const times = await page.evaluate(async pass => {
      const [m, v] = await Promise.all([import("./model.js"), import("./vault.js")]);
      const doc = m.blank();
      for (let i = 0; i < 1000; i++) {
        const p = m.create({ title: `지어낸 문제 ${i}`, details: "가".repeat(500), category: "home" });
        for (let j = 0; j < 3; j++) {
          const r = m.ask(p, "질문");
          m.receive(p, { life_solver: 1, kind: "answer", request: r.id, summary: "나".repeat(500), options: [{ name: "방법", pros: ["다".repeat(100)] }] });
        }
        doc.problems.push(p);
      }
      const vault = await v.setup(pass, doc);
      const time = async act => { const from = performance.now(); await act(); return performance.now() - from; };
      return { size: JSON.stringify(doc).length, save: await time(() => vault.save(structuredClone(doc))), find: await time(() => m.find(doc.problems, { text: "문제 999" })),
        similar: await time(() => m.similar(doc.problems, "지어낸 문제")) };
    }, PASS);
    await page.reload();
    const from = Date.now();
    await unlock(page);
    await page.waitForSelector(".counts");
    times.open = Date.now() - from;
    await go(page, "list");
    await page.waitForSelector("#result .item");
    times.list = Date.now() - from - times.open;
    console.log(JSON.stringify(times));
    for (const [name, most] of [["save", 1500], ["find", 1000], ["similar", 1000], ["open", 5000], ["list", 3000]]) assert.ok(times[name] < most, `${name}: ${times[name]} ms`);
  },

  /** The data survives the browser, is unreadable where it is stored, and opens only with the passphrase. */
  async keeping(browser, url) {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "life-"));
    const launch = async () => { const c = await chromium.launchPersistentContext(folder, { viewport: { width: 344, height: 882 }, locale: "ko-KR", acceptDownloads: true }); watch(c); return c; };
    let context = await launch(), page = await start(context, url);
    await setup(page);
    await register(page, { title: "비밀 제목", details: "비밀 상황", due: "2026-12-01", priority: "high" });
    await page.click("[data-name=photos] summary");
    await page.setInputFiles("input[type=file]", { name: "a.png", mimeType: "image/png", buffer: PNG });
    await page.waitForFunction(() => document.querySelector(".photos img")?.naturalWidth === 192);
    const [calendar] = await Promise.all([page.waitForEvent("download"), page.click("text=기한을 캘린더에 넣기")]);
    assert.match(fs.readFileSync(await calendar.path(), "utf8"), /DTSTART;VALUE=DATE:20261201/);
    const kept = await stored(page);
    assert.equal(kept.count, 3);
    assert.ok(!kept.text.includes("비밀") && !kept.text.includes("JFIF"));
    // An unfinished registration is kept when the user leaves for another app.
    await go(page, "new");
    await page.fill("#new [name=title]", "쓰다 만 것");
    await page.evaluate(() => { Object.defineProperty(document, "hidden", { value: true, configurable: true }); document.dispatchEvent(new Event("visibilitychange")); });
    await page.waitForTimeout(500);
    await context.close(); // the browser is really closed

    context = await launch();
    page = await start(context, url);
    assert.ok(!(await page.textContent("body")).includes("비밀"));
    await unlock(page, "wrong passphrase");
    await page.waitForSelector("#wrong:not([hidden])");
    assert.match(await page.textContent("#wrong"), /암호가 다릅니다/);
    await unlock(page);
    await page.waitForSelector("#soon");
    assert.match(await page.textContent("#soon"), /비밀 제목.*기한 \d+일 지남/s);
    await go(page, "new");
    await page.waitForFunction(() => document.querySelector("#new [name=title]")?.value === "쓰다 만 것");
    await go(page, "settings");
    const [file] = await Promise.all([page.waitForEvent("download"), page.click("text=암호화 백업 받기")]);
    const backup = fs.readFileSync(await file.path());
    assert.ok(!backup.includes("비밀"));
    // Two windows: the older one may not overwrite the newer one.
    const second = await start(context, url);
    await unlock(second);
    await second.waitForSelector(".counts");
    await register(page, { title: "첫 창에서 등록" });
    await second.evaluate(() => { location.hash = "new"; });
    await second.fill("#new [name=title]", "둘째 창에서 등록");
    await second.click("#new > .main");
    await said(second, "다른 창에서 먼저 바뀐");
    await go(second, "list");
    await second.waitForSelector("text=첫 창에서 등록");
    // Offline, after the first visit
    await page.evaluate(() => navigator.serviceWorker.ready);
    await context.setOffline(true);
    await page.reload();
    await unlock(page);
    await page.waitForSelector("text=첫 창에서 등록");
    await context.setOffline(false);
    // Lock, erase, and bring the backup back, with its photo
    await go(page, "settings");
    await page.click("text=지금 잠그기");
    await page.waitForSelector("#unlock");
    assert.ok(!(await page.textContent("body")).includes("첫 창"));
    await unlock(page);
    await page.click("text=모든 자료 지우기");
    await page.click(".row[role=group] .danger");
    await page.waitForSelector("#setup");
    assert.equal((await stored(page)).count, 0);
    const restore = async (buffer, pass) => {
      if (!await page.locator("#restore").isVisible()) await page.click("[data-name=restore] summary");
      await page.setInputFiles("#restore [name=file]", { name: "b.json", mimeType: "application/json", buffer });
      await page.fill("#restore [name=pass]", pass);
      await page.click("#restore button");
    };
    for (const [bad, pass, why] of [[Buffer.from("{}"), PASS, "백업 파일이 아니거나"], [backup, "wrong passphrase", "암호가 다릅니다"]]) {
      await restore(bad, pass);
      await page.waitForFunction(t => document.getElementById("wrong")?.textContent.includes(t), why);
      assert.equal((await stored(page)).count, 0);
    }
    await restore(backup, PASS);
    await page.click("text=비밀 제목");
    await page.click("[data-name=photos] summary");
    await page.waitForFunction(() => document.querySelector(".photos img")?.naturalWidth === 192);
    await context.close();
    fs.rmSync(folder, { recursive: true });
  },

  /** Every screen on every width, dark, and with letters twice as large. */
  async looks(browser, url) {
    const sizes = [["344", 344], ["430", 430], ["690", 690], ["960", 960], ["1280", 1280], ["dark", 344, { colorScheme: "dark" }], ["large", 344]];
    await Promise.all(sizes.map(async ([name, width, extra]) => {
      const page = await fresh(browser, url, { viewport: { width, height: 882 }, deviceScaleFactor: shots ? 2 : 1, ...extra });
      if (name === "large") await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
      const see = async view => { await page.waitForTimeout(80); await fits(page, `${name} ${view}`); if (shots) await page.screenshot({ path: `${shots}/${name}-${view}.png`, fullPage: true }); };
      await see("setup");
      await setup(page);
      await see("empty");
      await register(page, { title: "보증금 반환 문의", category: "legal", priority: "high", due: "2026-12-01" });
      assert.match(await page.textContent("#caution"), /변호사/);
      await register(page, { title: "거실 장판이 들떴어요", details: "창가 쪽이 손바닥만큼 들떠 발에 걸립니다." });
      await ask(page, "직접 고칠 수 있나요?");
      await page.evaluate(() => { document.getElementById("said").hidden = true; });
      await see("detail");
      await ask(page, "업체는 어떻게 고르나요?", false);
      for (const summary of await page.locator("#view > details > summary").all()) await summary.click();
      await see("open");
      for (const view of ["home", "new/voice", "list", "archive", "settings"]) { await go(page, view); await page.waitForSelector("h2.title"); await see(view.replace("/", "-")); }
      assert.deepEqual(page.problems, [], name);
      await page.context().close();
    }));
  },

  /** Installable, an app of its own, and NEXUS only links to it. */
  async install(browser, url) {
    const page = await fresh(browser, url);
    await page.evaluate(() => navigator.serviceWorker.ready);
    const cdp = await page.context().newCDPSession(page);
    const { errors, manifest } = await cdp.send("Page.getAppManifest");
    assert.deepEqual(errors, []);
    assert.deepEqual((await cdp.send("Page.getInstallabilityErrors")).installabilityErrors.filter(e => e.errorId !== "in-incognito"), []);
    assert.deepEqual([manifest.id, manifest.startUrl, manifest.scope], [url, url, url]);
    if (site) return;
    await setup(page);
    await page.context().route("https://**", route => route.abort());
    const nexus = await page.context().newPage();
    await nexus.goto(url.replace("life-solver", "dashboard"));
    await nexus.click("#open-settings");
    const box = await nexus.locator("#open-life").boundingBox();
    assert.ok(box.height >= 44);
    if (shots) await nexus.screenshot({ path: `${shots}/nexus-settings.png` });
    await nexus.click("#open-life");
    await nexus.waitForSelector("#unlock"); // the link does not carry the key
    assert.equal(nexus.url(), url);
    // Left alone for more than ten minutes
    await page.clock.install({ time: Date.now() + 11 * 60_000 });
    await page.evaluate(() => { Object.defineProperty(document, "hidden", { value: false, configurable: true }); document.dispatchEvent(new Event("visibilitychange")); });
    await page.waitForSelector("#unlock");
  },
};

(async () => {
  await new Promise(done => server.listen(0, "127.0.0.1", done));
  const url = site || `http://localhost:${server.address().port}${BASE}life-solver/`;
  const browser = await chromium.launch();
  // `growth` measures time, so it never shares the browser with the others: tests/test_life_solver_speed.py runs it by itself (#325).
  const names = process.argv[2] ? [process.argv[2]] : Object.keys(checks).filter(name => name !== "growth");
  const results = await Promise.allSettled(names.map(name => checks[name](browser, url)));
  await browser.close();
  server.close();
  results.forEach((r, i) => console.log(r.status === "fulfilled" ? `ok ${names[i]}` : `FAILED ${names[i]}: ${r.reason.stack}`));
  process.exit(results.some(r => r.status === "rejected") ? 1 : 0);
})();
