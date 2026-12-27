// The install page in a real Chromium: phone, PC, already received, offline, unknown project. Alerts here are made up.
const assert = require("node:assert"), fs = require("node:fs"), http = require("node:http"), os = require("node:os"), path = require("node:path");
const { chromium } = require("playwright");
const ROOT = path.join(__dirname, ".."), SHOTS = process.env.SHOTS;
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".json": "application/json", ".webmanifest": "application/manifest+json" };
const data = JSON.parse(fs.readFileSync(path.join(ROOT, "docs/install/projects.json"), "utf8"));
const event = (more = {}) => ({ id: "life-solver-1-trial", project: "life-solver", version: "20260302-00000000", stage: "trial", update: false, line: "가상 알림: 시험판을 설치할 수 있습니다", left: ["가상 남은 일"],
  checked: "2026-03-02T00:00:00Z", at: "2026-03-02T00:00:00Z", until: "2026-03-09T00:00:00Z", proof: {}, ...more });
data.events = [event(), event({ id: "nexus-1-trial", project: "nexus", line: "가상 알림: 새 화면", update: true })];
data.projects.push({ id: "tool", name: "가상 도구", about: "PC 도구", kind: "file", os: ["Windows"], state: "trial", left: ["서명"], version: "1.0", sha256: "a".repeat(64),
  url: "https://github.com/hansom81-art/AB-Management-Test/releases/download/v1.0/tool.exe" }, { id: "bad", name: "가상 오류", about: "틀린 주소", kind: "file", os: ["Windows"], state: "trial", left: [], version: "1", url: "https://example.com/x", sha256: "" });

(async () => {
  const site = http.createServer((q, a) => {
    const name = path.join(ROOT, "docs", decodeURIComponent(q.url.split("?")[0]).replace(/\/$/, "/index.html"));
    if (name.endsWith("install/projects.json")) return a.writeHead(200, { "Content-Type": TYPES[".json"] }).end(JSON.stringify(data));
    if (!fs.existsSync(name)) return a.writeHead(404).end();
    a.writeHead(200, { "Content-Type": TYPES[path.extname(name)] ?? "text/plain" }).end(fs.readFileSync(name));
  }).listen(0);
  const base = `http://localhost:${site.address().port}/install/`, folder = fs.mkdtempSync(path.join(os.tmpdir(), "release-")), problems = [];
  // Installation is offered in an ordinary profile only, so a new context is not enough.
  const phone = await chromium.launchPersistentContext(folder, { channel: "chromium", viewport: { width: 390, height: 844 }, locale: "ko-KR", args: ["--bypass-app-banner-engagement-checks"], deviceScaleFactor: SHOTS ? 2 : 1 });
  const watch = page => page.on("pageerror", e => problems.push(e.message)).on("console", m => m.type() === "error" && problems.push(m.text()));
  const shot = (page, name) => SHOTS && page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true });
  const fits = async (page, name) => {
    for (const width of [344, 430, 690, 960, 1280]) for (const size of ["100%", "200%"]) {
      await page.setViewportSize({ width, height: 844 });
      await page.evaluate(s => { document.documentElement.style.fontSize = s; }, size);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name} ${width} ${size}`);
    }
    await page.evaluate(() => { document.documentElement.style.fontSize = ""; });
    await page.setViewportSize({ width: 390, height: 844 });
    assert.deepEqual(await page.$$eval("button, a.button, a.item", all => all.filter(x => x.offsetParent && x.getBoundingClientRect().height < 43.5).map(x => x.outerHTML.slice(0, 80))), [], name);
  };

  const page = await phone.newPage();
  watch(page);
  await page.goto(`${base}?p=life-solver&e=life-solver-1-trial`);
  await page.getByRole("button", { name: "LIFE SOLVER 설치" }).waitFor(); // offered by the browser itself
  await page.getByText("시험판", { exact: true }).waitFor();
  await page.getByText("가상 남은 일").waitFor();
  await page.getByText(/지금 배포된 버전 \d{8}-[0-9a-f]{8}/).waitFor(); // newer than the alert's: read from the app
  assert.equal(await page.locator("#open").evaluate(a => a.href), new URL("../life-solver/", base).href);
  await page.locator("#icon").waitFor();
  assert.equal(await page.locator("a[href*='github.com']").count(), 0, "the owner is not sent to GitHub");
  await fits(page, "설치");
  await shot(page, "install");
  await page.emulateMedia({ colorScheme: "dark" });
  await shot(page, "install-dark");
  await page.emulateMedia({ colorScheme: "light" });

  // Received and opened on this device, and shown both here and in NEXUS.
  await page.evaluate(async () => { await self.releaseLog.got({ e: "life-solver-1-trial", p: "life-solver", got: Date.parse("2026-03-02T01:00:00Z") }); await self.releaseLog.opened("life-solver-1-trial", Date.now()); });
  await page.goto(base);
  await page.getByText(/이 기기에서 .*에 받음, 눌러서 열음/).waitFor();
  assert.equal(await page.getByText("이 기기에서 받은 기록 없음").count(), 1);
  await fits(page, "목록");
  await shot(page, "list");
  await page.goto(`${base}?p=nothing`);
  await page.getByText("알 수 없는 앱입니다").waitFor();
  const nexus = await phone.newPage();
  await nexus.route(/api\.github\.com|raw\.githubusercontent\.com/, route => route.abort());
  await nexus.goto(new URL("../dashboard/", base).href);
  await nexus.locator("#open-alerts").click();
  await nexus.locator("#release-list a", { hasText: "LIFE SOLVER 시험판" }).getByText(/에 받음/).waitFor();
  await shot(nexus, "nexus");
  await nexus.locator("#release-list a", { hasText: "NEXUS 시험판 업데이트" }).click();
  await nexus.waitForURL(`${base}?p=nexus&e=nexus-1-trial`);
  await nexus.close();

  // Offline: said, with one button. Back online the button works.
  await page.route("**/projects.json", route => route.abort());
  await page.goto(`${base}?p=life-solver`);
  await page.getByText("인터넷 연결을 확인하고").waitFor();
  assert.match(problems.pop(), /ERR_FAILED/);
  await page.unroute("**/projects.json");
  await page.getByRole("button", { name: "다시 시도" }).click();
  await page.getByRole("heading", { name: "LIFE SOLVER" }).waitFor();
  await phone.close();

  // Other devices: one step by hand, and a file for another system is not presented as installable.
  const browser = await chromium.launch(), agent = async (userAgent, address, check) => {
    const context = await browser.newContext({ userAgent, locale: "ko-KR" }), other = await context.newPage();
    watch(other);
    await other.goto(base + address);
    await check(other);
    await context.close();
  };
  const android = "Mozilla/5.0 (Linux; Android 16; SM-F966N) AppleWebKit/537.36 (KHTML, like Gecko)", windows = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140 Safari/537.36";
  await Promise.all([
    agent(`${android} SamsungBrowser/29.0 Chrome/136 Mobile`, "?p=life-solver", p => p.getByText("현재 페이지 추가").waitFor()),
    agent(`${android} Chrome/140 Mobile`, "?p=life-solver", p => p.getByText("메뉴(⋮)에서").waitFor()),
    agent(`${android} Chrome/140 Mobile KAKAOTALK 26`, "?p=life-solver", p => p.getByText("다른 브라우저로 열기").waitFor()),
    agent(windows, "?p=life-solver", p => p.getByText("주소창 오른쪽").waitFor()),
    agent(windows, "?p=tool", async p => { assert.equal(await p.getByRole("link", { name: "공식 파일 받기" }).getAttribute("href"), data.projects.find(x => x.id === "tool").url); await p.getByText("a".repeat(64)).waitFor(); assert.equal(await p.getByText("설치할 수 없습니다").count(), 0); }),
    agent(`${android} Chrome/140 Mobile`, "?p=tool", p => p.getByText("Windows용입니다. 지금 기기(Android)에는").waitFor()),
    agent(windows, "?p=bad", async p => { await p.getByText("확인하지 못해 열지 않습니다").waitFor(); assert.equal(await p.locator("a[href*='example.com']").count(), 0); }),
  ]);
  await browser.close();
  assert.deepEqual(problems, []);
  site.close();
  fs.rmSync(folder, { recursive: true, force: true });
  console.log("ok");
})().catch(error => { console.error(error); process.exit(1); });
