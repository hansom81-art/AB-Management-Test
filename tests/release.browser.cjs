// The install page in a real Chromium: phone, PC, already received, offline, unknown project. Alerts here are made up.
const assert = require("node:assert"), fs = require("node:fs"), http = require("node:http"), os = require("node:os"), path = require("node:path");
const { chromium } = require("playwright");
const ROOT = path.join(__dirname, ".."), SHOTS = process.env.SHOTS;
const AB = JSON.parse(fs.readFileSync(path.join(ROOT, "docs/workspace/manifest.webmanifest"), "utf8")).icons[0].src.match(/icons\/(.+)-192/)[1]; // the current icon's name
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".json": "application/json", ".webmanifest": "application/manifest+json" };
const data = JSON.parse(fs.readFileSync(path.join(ROOT, "docs/install/projects.json"), "utf8"));
const event = (more = {}) => ({ id: "life-solver-1-trial", project: "life-solver", version: "20260302-00000000", stage: "trial", update: false, line: "가상 알림: 시험판을 설치할 수 있습니다", left: ["가상 남은 일"],
  checked: "2026-03-02T00:00:00Z", at: "2026-03-02T00:00:00Z", until: "2026-03-09T00:00:00Z", proof: {}, ...more });
data.events = [event(), event({ id: "nexus-1-trial", project: "nexus", line: "가상 알림: 새 화면", update: true })];
data.projects.push({ id: "tool", name: "가상 도구", about: "PC 도구", kind: "file", os: ["Windows"], state: "trial", left: ["서명"], version: "1.0", sha256: "a".repeat(64),
  url: "https://github.com/hansom81-art/AB-Management-Test/releases/download/v1.0/tool.exe" }, { id: "bad", name: "가상 오류", about: "틀린 주소", kind: "file", os: ["Windows"], state: "trial", left: [], version: "1", url: "https://example.com/x", sha256: "" });

let broken = null; // [end of a file name, what is deployed instead]

(async () => {
  const site = http.createServer((q, a) => {
    const name = path.join(ROOT, "docs", decodeURIComponent(q.url.split("?")[0]).replace(/\/$/, "/index.html"));
    if (name.endsWith("install/projects.json")) return a.writeHead(200, { "Content-Type": TYPES[".json"] }).end(JSON.stringify(data));
    if (broken && name.endsWith(broken[0])) return broken[1] === null ? a.writeHead(404).end() : a.writeHead(200, { "Content-Type": TYPES[path.extname(name)] }).end(broken[1]);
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
  // The install centre in NEXUS (#245). Chromium's offers are its own; only the answer to its question is made up,
  // because a test cannot press the system's window.
  const nexus = await phone.newPage(), installable = data.projects.filter(p => p.kind === "pwa"), card = id => nexus.locator(`#app-${id}`);
  watch(nexus);
  nexus.setDefaultTimeout(10000);
  await nexus.route(/api\.github\.com|raw\.githubusercontent\.com/, route => route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*" }, contentType: "application/json", body: "[]" }));
  await nexus.addInitScript(() => {
    self.asked = [];
    self.outcome = "dismissed";
    BeforeInstallPromptEvent.prototype.prompt = async () => { asked.push([new URL(document.querySelector("link[rel=manifest]").href).pathname, navigator.userActivation.isActive]); };
    Object.defineProperty(BeforeInstallPromptEvent.prototype, "userChoice", { get: async () => ({ outcome: self.outcome }) });
  });
  const start = async () => { await nexus.goto(new URL("../dashboard/", base).href); await nexus.locator("#open-apps").waitFor(); };
  const centre = async () => { await start(); await nexus.locator("#open-apps").click(); await nexus.locator("#apps-note", { hasText: "새로 설치할" }).waitFor(); };
  const count = nexus.locator("#apps-count"), press = id => card(id).getByRole("button", { name: /설치$/ }).click();
  await start();
  await count.waitFor();
  assert.equal(await count.textContent(), String(installable.length));
  await centre();
  assert.deepEqual(await nexus.$$eval("#apps-new article", all => all.map(a => a.id)), installable.map(p => `app-${p.id}`));
  assert.ok(await count.isHidden());
  for (const p of installable) {
    assert.equal(await card(p.id).getByRole("status").textContent(), "설치 가능", p.id);
    assert.equal(await card(p.id).getByRole("link", { name: "앱 열기" }).evaluate(a => a.href), new URL(`../${p.path}`, base).href);
    assert.ok(await card(p.id).locator("img").evaluate(async i => { await i.decode(); return i.naturalWidth === 192; }), p.id);
  }
  // One press on each app brings the browser's question for that app, while the press still counts.
  for (const p of installable) {
    await press(p.id);
    await card(p.id).getByText("설치하지 않았습니다.").waitFor();
  }
  assert.deepEqual(await nexus.evaluate(() => asked), installable.map(p => [`/${p.path}manifest.webmanifest`, true]));
  assert.match(await nexus.evaluate(() => document.querySelector("link[rel=manifest]").href), /\/dashboard\/manifest/);
  await nexus.evaluate(() => { outcome = "accepted"; });
  await press("ab-workspace");
  await card("ab-workspace").getByText("설치하는 중입니다").waitFor();
  await nexus.evaluate(() => dispatchEvent(new Event("appinstalled")));
  await card("ab-workspace").getByText("설치했습니다.").waitFor();
  assert.match(await nexus.evaluate(() => document.querySelector("link[rel=manifest]").href), /\/dashboard\/manifest/);
  // Installed here: no longer new, with the time and what is not known. Seen before: not counted again.
  await centre();
  assert.equal(await nexus.locator("#apps-new #app-ab-workspace").count(), 0);
  await nexus.locator("#apps-others summary").click();
  await card("ab-workspace").getByText(/설치함\. 그 뒤에 지웠는지는 알 수 없습니다/).waitFor();
  for (const p of data.projects.filter(p => p.kind === "soon")) {
    assert.match(await card(p.id).textContent(), /준비 중 · 아직 설치할 수 없음/);
    assert.ok(await card(p.id).getByRole("button", { name: "설치" }).isDisabled());
    assert.equal(await card(p.id).locator("a").count(), 0);
  }
  await start();
  await nexus.waitForTimeout(2500);
  assert.ok(await count.isHidden());
  // A browser that never offers: one step and the exact address, in the same card.
  await nexus.addInitScript(() => addEventListener("beforeinstallprompt", e => { if (self.silent) e.stopImmediatePropagation(); }, true));
  await phone.grantPermissions(["clipboard-read", "clipboard-write"]);
  await centre();
  await nexus.evaluate(() => { silent = true; });
  await press("life-solver");
  await card("life-solver").getByText("앱 주소 복사").click();
  await card("life-solver").getByText("복사했습니다").waitFor();
  assert.equal(await nexus.evaluate(() => navigator.clipboard.readText()), new URL("../life-solver/", base).href);
  assert.match(await card("life-solver").textContent(), /‘앱 열기’를 누른 뒤/);
  await nexus.locator("#apps-others").evaluate(d => { d.open = true; });
  for (const width of [344, 390, 690, 1280]) for (const text of ["100%", "200%"]) {
    await nexus.setViewportSize({ width, height: 844 });
    await nexus.evaluate(s => { document.documentElement.style.fontSize = s; }, text);
    assert.deepEqual(await nexus.$$eval("#apps, #apps article", all => all.filter(b => b.scrollWidth > b.clientWidth + 1).map(b => b.id)), [], `${width} ${text}`);
    assert.deepEqual(await nexus.$$eval("#apps button, #apps a, #apps summary", all => all.filter(b => b.offsetParent && b.getBoundingClientRect().height < 43.5).map(b => b.textContent)), []);
    if (SHOTS && text === "100%") await nexus.screenshot({ path: path.join(SHOTS, `centre-${width}.png`) });
  }
  await nexus.setViewportSize({ width: 390, height: 844 });
  // Whatever is wrong with a deployment: not counted, not offered as new, its button is off and the reason is written.
  await nexus.evaluate(() => localStorage.removeItem("ab-installed"));
  for (const [file, body, why] of [["workspace/sw.js", "20200101-00000000", "버전이 다름"], ["workspace/sw.js", null, "서비스 워커 없음 (HTTP 404)"], ["workspace/manifest.webmanifest", "{", "설치 정보를 읽을 수 없음"],
    ["workspace/manifest.webmanifest", "{\"name\":\"x\",\"display\":\"standalone\",\"icons\":[]}", "192x192 아이콘"], [`${AB}-512.png`, fs.readFileSync(path.join(ROOT, `docs/workspace/icons/${AB}-192.png`)), "512x512 아이콘"], ["workspace/index.html", null, "앱 화면 없음"]]) {
    broken = [file, body];
    await centre();
    const text = await card("ab-workspace").textContent();
    assert.ok(text.includes("설치 불가") && text.includes(why), text);
    assert.equal(await nexus.locator("#apps-new #app-ab-workspace").count(), 0);
    assert.ok(await card("ab-workspace").getByRole("button", { name: "설치", includeHidden: true }).isDisabled());
    assert.equal(await card("life-solver").getByRole("status").textContent(), "설치 가능");
  }
  await nexus.evaluate(() => localStorage.removeItem("ab-app-seen"));
  await start();
  await count.waitFor();
  assert.equal(await count.textContent(), String(installable.length - 1));
  await page.goto(`${base}?p=ab-workspace`);
  await page.getByText("지금은 설치할 수 없습니다").waitFor();
  assert.equal(await page.getByRole("button", { name: "AB WORKSPACE 설치" }).count(), 0);
  broken = null;
  assert.deepEqual(problems.splice(0).filter(t => !/404/.test(t)), []);
  await page.goto(`${base}?p=call-log`);
  assert.ok(await page.getByRole("button", { name: "설치 준비 중" }).isDisabled());
  assert.equal(await page.locator("#open").count(), 0);
  // Opened as an installed app: said so, and not offered. The window mode is made up: headless Chromium opens a tab.
  const app = await phone.newPage();
  await app.addInitScript(() => { const real = matchMedia.bind(self); self.matchMedia = q => /standalone/.test(q) ? { matches: true } : real(q); });
  await app.goto(new URL("../dashboard/?demo=1", base).href);
  await app.locator("#open-apps").click();
  await app.locator("#app-nexus").getByText("지금 설치된 앱으로 보고 있습니다").waitFor({ state: "attached" });
  assert.equal(await app.locator("#app-nexus button").count(), 0);
  await app.close();
  // No connection: said, and nothing is offered.
  await nexus.route("**/projects.json", route => route.abort());
  await start();
  await nexus.locator("#open-apps").click();
  await nexus.getByText("앱 목록을 불러오지 못했습니다").waitFor();
  assert.equal(await nexus.locator("#apps article").count(), 0);
  await nexus.close();
  assert.deepEqual(problems.splice(0).filter(t => !/ERR_FAILED/.test(t)), []);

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
    agent("Mozilla/5.0 (Android 16; Mobile; rv:140.0) Gecko/140.0 Firefox/140.0", "?p=life-solver", p => p.getByText("메뉴(⋮)에서").waitFor()),
    agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0", "?p=life-solver", p => p.getByText("앱 설치를 지원하지 않습니다").waitFor()),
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
