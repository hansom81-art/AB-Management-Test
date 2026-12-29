// Real-browser checks of bringing records into LIFE SOLVER and of the candidate for asking directly (#325). Every case is made up.
// Run by tests/test_life_solver.py. SHOTS=<directory> also saves screenshots.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { chromium } = require("playwright");

const ROOT = path.join(__dirname, ".."), PASS = "made up passphrase", OTHER = "another passphrase", shots = process.env.SHOTS;
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".webmanifest": "application/manifest+json" };
const PNG = fs.readFileSync(path.join(ROOT, "docs/life-solver/icons/life-1-192.png"));
const REAL = fs.readFileSync(path.join(__dirname, "life_consult_answers/claude.json"), "utf8");
const server = http.createServer((request, reply) => {
  let file = path.join(ROOT, decodeURIComponent(request.url.split("?")[0]));
  if (file.endsWith("/")) file += "index.html";
  if (!file.startsWith(ROOT) || !fs.existsSync(file)) return reply.writeHead(404).end();
  return reply.writeHead(200, { "Content-Type": TYPES[path.extname(file)] ?? "application/octet-stream" }).end(fs.readFileSync(file));
});

async function open(browser, url, script) {
  const context = await browser.newContext({ viewport: { width: 344, height: 882 }, locale: "ko-KR", acceptDownloads: true });
  context.setDefaultTimeout(15_000);
  if (script) await context.addInitScript(script);
  const page = await context.newPage();
  page.problems = [];
  page.asked = [];
  page.on("pageerror", e => page.problems.push(e.message));
  page.on("console", m => page.problems.push(m.text()));
  page.on("request", r => { if (!r.url().startsWith("http://localhost") && !r.url().startsWith("blob:")) page.asked.push(r.url()); });
  await page.goto(url);
  return page;
}
const fits = async (page, name) => {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth) <= 0, `${name}: too wide`);
  if (shots) await page.screenshot({ path: `${shots}/${name}.png`, fullPage: true });
};
const saved = async (page, press) => { const [file] = await Promise.all([page.waitForEvent("download"), press()]); return fs.readFileSync(await file.path()); };
const said = (page, text) => page.waitForFunction(t => !document.getElementById("said").hidden && document.getElementById("said").textContent.includes(t), text);
const go = async (page, hash) => { await page.evaluate(h => { location.hash = h; }, hash); };
async function setup(page, pass) {
  await page.fill("#setup [name=pass]", pass);
  await page.fill("#setup [name=same]", pass);
  await page.click("#setup button");
  await page.waitForSelector(".counts");
}
async function look(page, buffer, pass = "") {
  await go(page, "settings");
  await page.waitForSelector("#bring-file");
  await page.setInputFiles("#bring-file [name=file]", { name: "x.json", mimeType: "application/json", buffer });
  await page.fill("#bring-file [name=pass]", pass);
  await page.click("#bring-file button");
}
async function merge(page, buffer, expected, pass) {
  await look(page, buffer, pass);
  await page.waitForSelector("#plan");
  assert.deepEqual(await page.locator("#plan li").allTextContents(), expected);
  if (!await page.locator("#merge >> text='합치기'").count()) return page.click("#merge >> text=그만두기");
  await page.click("#merge >> text='합치기'");
  return page.waitForSelector("#bring-file");
}
const plain = async page => {
  await go(page, "settings");
  await page.click("text=암호 없이 내보내기");
  return JSON.parse(await saved(page, () => page.click(".row[role=group] .danger")));
};

const checks = {
  async asking(browser, base) {
    const url = `${base}prototypes/life-consult/`;
    const none = await open(browser, url);
    await none.waitForFunction(() => document.getElementById("engine").textContent.includes("바로 답할 수 없습니다"));
    assert.ok(await none.isDisabled("#talk button")); // it does not pretend

    const page = await open(browser, url, () => { window.madeUp = async text => { window.sent = text; if (window.fail) throw window.fail; return window.reply(text); }; });
    await page.waitForFunction(() => document.getElementById("engine").textContent.includes("실제 AI의 답이 아닙니다"));
    await page.evaluate(() => { window.fail = { code: "rate_limited" }; });
    const words = "거실 장판이 떠요. 저녁마다 인터넷이 끊겨요. 관리비가 두 배예요. 010-1234-5678";
    await page.fill("#talk textarea", words);
    await page.click("#talk button");
    await said(page, "사용량 한도");
    assert.equal(await page.inputValue("#talk textarea"), words); // a failure loses nothing
    await page.evaluate(real => { window.fail = null; window.reply = text => text.includes("<말>") ? real : JSON.stringify({ life_solver: 1, kind: "answer", source: "Claude", request: /LS-[A-Z]+/.exec(text)[0], summary: "지어낸 두 번째 답" }); }, REAL);
    await page.click("#talk button");
    await page.waitForSelector("[data-problem] >> nth=2");
    assert.ok(!(await page.evaluate(() => window.sent)).includes("1234"));
    assert.deepEqual([...new Set(await page.locator("[data-problem] .badge.bad").allTextContents())], ["모의 응답"]);
    const shown = await page.textContent("#list");
    assert.ok(!shown.includes("[object"));
    for (const text of ["무료", "미확인", "30분 이내", "비용이 없다"]) assert.ok(shown.includes(text), text);
    const first = await page.textContent("#one");
    assert.match(first, /공유기/); // urgent and due first
    await page.click("#now >> text=했어요");
    await page.waitForFunction(old => document.getElementById("one").textContent !== old, first);
    await page.fill("[data-problem] >> nth=0 >> textarea", "더 싸게 할 수 있나요?");
    await page.click("[data-problem] >> nth=0 >> button");
    await page.waitForSelector("text=지어낸 두 번째 답");
    await fits(page, "consult");
    assert.deepEqual([page.problems, page.asked], [[], []]);

    // Into LIFE SOLVER, twice, and still there after a restart.
    const file = await saved(page, () => page.click("#save")), app = await open(browser, `${base}docs/life-solver/`);
    await setup(app, PASS);
    await merge(app, file, ["새로 넣음: 3개"]);
    await merge(app, file, ["이미 있어 넣지 않음: 3개"]);
    await app.reload();
    await app.fill("#unlock [name=pass]", PASS);
    await app.click("#unlock button");
    await app.waitForSelector(".tabs a");
    assert.deepEqual((await plain(app)).problems, JSON.parse(file).problems);
    assert.deepEqual([app.problems, app.asked], [[], []]);
  },

  async merging(browser, base) {
    const url = `${base}docs/life-solver/`, [phone, tablet] = await Promise.all([open(browser, url), open(browser, url)]);
    await Promise.all([setup(phone, PASS), setup(tablet, OTHER)]);
    for (const [page, title] of [[phone, "전화의 문제"], [tablet, "태블릿의 문제"]]) {
      await go(page, "new");
      await page.fill("#new [name=title]", title);
      await page.click("#new > .main");
      await page.waitForSelector("[data-name=photos] summary");
    }
    await tablet.click("[data-name=photos] summary");
    await tablet.setInputFiles("input[type=file]", { name: "a.png", mimeType: "image/png", buffer: PNG });
    await tablet.waitForFunction(() => document.querySelector(".photos img")?.naturalWidth === 192);
    const backup = async page => { await go(page, "settings"); return saved(page, () => page.click("text=암호화 백업 받기")); };
    const theirs = await backup(tablet), mine = await backup(phone), before = await plain(phone);
    // Whatever is wrong with the file, nothing changes.
    const cut = JSON.parse(theirs);
    for (const id of Object.keys(cut.photos)) cut.photos[id].data = cut.photos[id].data.slice(0, -8) + "AAAAAAA=";
    for (const [file, pass, why] of [[theirs, "", "암호를 적으세요"], [theirs, "wrong passphrase", "암호가 다릅니다"], [Buffer.from(JSON.stringify(cut)), OTHER, "사진이 손상"],
      [theirs.subarray(0, 300), OTHER, "읽을 수 있는 파일이 아닙니다"], [Buffer.from('{"schema":1,"problems":[{}]}'), "", "손상되었습니다"]]) {
      await look(phone, file, pass);
      await said(phone, why);
      assert.deepEqual(await plain(phone), before, why);
    }
    await look(phone, theirs, OTHER);
    await phone.waitForSelector("#plan");
    await fits(phone, "merge");
    await phone.click("#merge >> text=그만두기");
    assert.deepEqual(await plain(phone), before);
    await merge(phone, theirs, ["새로 넣음: 1개"], OTHER);
    await merge(phone, theirs, ["이미 있어 넣지 않음: 1개"], OTHER);
    assert.deepEqual((await plain(phone)).problems.map(p => p.title), ["전화의 문제", "태블릿의 문제"]);
    // The photo came along, and is sealed with this phone's own key.
    await go(phone, "list");
    await phone.click("text=태블릿의 문제");
    await phone.click("[data-name=photos] summary");
    await phone.waitForFunction(() => document.querySelector(".photos img")?.naturalWidth === 192);
    // 해결노트's file, with what it cannot hold in this app's fields still shown.
    await merge(phone, fs.readFileSync(path.join(__dirname, "life_note_export.json")), ["새로 넣음: 3개"]);
    await go(phone, "p/note-synth0001");
    await phone.waitForSelector("text=1만원쯤");
    await fits(phone, "from-note");
    // Back to before the merge with the backup taken first.
    await go(phone, "settings");
    await phone.click("text=지금 잠그기");
    await phone.waitForSelector("#unlock");
    await phone.click("[data-name=restore] summary");
    await phone.setInputFiles("#restore [name=file]", { name: "b.json", mimeType: "application/json", buffer: mine });
    await phone.fill("#restore [name=pass]", PASS);
    await phone.check("#restore [name=sure]");
    await phone.click("#restore button");
    await phone.waitForSelector(".tabs a");
    assert.deepEqual(await plain(phone), before);
    assert.deepEqual([phone.problems, phone.asked, tablet.problems], [[], [], []]);
  },
};

(async () => {
  await new Promise(done => server.listen(0, "127.0.0.1", done));
  const base = `http://localhost:${server.address().port}/`, browser = await chromium.launch(), names = Object.keys(checks);
  const results = await Promise.allSettled(names.map(name => checks[name](browser, base)));
  await browser.close();
  server.close();
  results.forEach((r, i) => console.log(r.status === "fulfilled" ? `ok ${names[i]}` : `FAILED ${names[i]}: ${r.reason.stack}`));
  process.exit(results.some(r => r.status === "rejected") ? 1 : 0);
})();
