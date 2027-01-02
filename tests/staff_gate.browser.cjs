// The staff screen in several browsers (one context = one device) over the real server code. Google's button and Drive are stand-ins.
// The staff screen has a server of its own here, as it will have an address of its own, with nothing on it but what site_files.py puts there.
// Run by tests/test_staff_gate.py. SHOTS=<directory> also saves screenshots.
const assert = require("node:assert/strict"), fs = require("node:fs"), http = require("node:http"), os = require("node:os"), path = require("node:path"), { execFileSync } = require("node:child_process");
const { chromium } = require("playwright");
const { world, CLIENT, GATE, PLANS } = require("./staff_gate_world.cjs");
const DOCS = path.join(__dirname, "..", "docs"), BASE = "/AB-Management-Test/", shots = process.env.SHOTS;
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".webmanifest": "application/manifest+json", ".json": "application/json" };
const missing = [], serve = (base, folder) => http.createServer((q, r) => {
  let name = decodeURIComponent(q.url.split("?")[0]); if (name.endsWith("/")) name += "index.html";
  const file = path.join(folder(), name.slice(base.length));
  if (!name.startsWith(base) || !fs.existsSync(file)) { missing.push(q.url); return r.writeHead(404).end(); }
  r.writeHead(200, { "Content-Type": TYPES[path.extname(file)] }).end(fs.readFileSync(file));
});
let made; // what site_files.py made
const server = serve(BASE, () => DOCS), own = serve("/", () => made);
// Google's button: a press signs in as the account chosen in this device's Google window.
const GSI = `self.google = { accounts: { id: { initialize: o => { self.gsi = o; }, disableAutoSelect() {}, renderButton: box => { const b = document.createElement("button"); b.className = "gsi"; b.textContent = "Google 계정으로 로그인"; b.onclick = async () => self.gsi.callback({ credential: await self.pickAccount(self.gsi.nonce, self.gsi.client_id) }); box.replaceChildren(b); } },
  oauth2: { hasGrantedAllScopes: () => true, initTokenClient: o => ({ requestAccessToken: async () => { self.scope = o.scope; o.callback({ access_token: await self.driveToken(o.login_hint) }); } }) } } };`;

(async () => {
  await Promise.all([server, own].map(s => new Promise(done => s.listen(0, done))));
  const site = `http://localhost:${own.address().port}`;
  made = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "staff-site-")), "site");
  execFileSync("python3", ["prototypes/staff-gate/site_files.py", made, "--test-home", site], { cwd: path.join(__dirname, "..") });
  const home = `http://localhost:${server.address().port}${BASE}workspace/`, start = `${site}/staff/#${GATE}`, w = world(site).ready(), browser = await chromium.launch();
  const drives = {}; // each person's own Drive
  async function device(width = 390, more = {}) {
    const context = await browser.newContext({ viewport: { width, height: 860 }, locale: "ko-KR", deviceScaleFactor: shots ? 2 : 1, ...more }), d = { context, account: null, drive: null, offline: false };
    const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
    await context.exposeFunction("pickAccount", (nonce, client) => { assert.equal(client, CLIENT); return w.token(d.account, { nonce }); });
    await context.exposeFunction("driveToken", hint => { d.hint = hint; return `drive:${(d.drive ?? d.account).email}`; });
    await context.route("https://**", route => route.abort());
    await context.route("https://accounts.google.com/gsi/client", route => route.fulfill({ contentType: "text/javascript", body: GSI }));
    await context.route("https://script.google.com/**", async route => {
      if (d.offline) return route.abort();
      const q = route.request();
      if (q.url().includes("SYNTHETIC-LEDGER")) { d.ledger = (d.ledger ?? 0) + 1; return d.refuse ? route.fulfill({ contentType: "text/html", body: "" }) : route.fulfill({ contentType: "text/html", body: "<title>played</title>가상 대장 화면<script>top.postMessage({ ledger: 'shown' }, '*')</script>" }); } // tests/hosted_ledger.browser.cjs has the real one
      assert.equal(q.method(), "POST"); assert.equal(q.url(), `https://script.google.com/macros/s/${GATE}/exec`); assert.equal(q.headers().cookie, undefined);
      const body = w.raw(q.postData());
      if (d.slow) { const s = d.slow; d.slow = null; await s; }
      return route.fulfill({ contentType: "application/json", headers: cors, body }).catch(() => {});
    });
    await context.route("https://www.googleapis.com/**", route => {
      const q = route.request(), u = new URL(q.url()), email = (q.headers().authorization ?? "").replace("Bearer drive:", ""), mine = drives[email] ??= {}, json = v => route.fulfill({ contentType: "application/json", headers: cors, body: JSON.stringify(v) });
      if (q.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
      if (u.pathname === "/drive/v3/about") return json({ user: { emailAddress: email } });
      if (u.pathname === "/drive/v3/files" && q.method() === "GET") return json({ files: mine.id ? [{ id: mine.id }] : [] });
      if (u.pathname === "/drive/v3/files") { mine.id = `file-${email}`; return json({ id: mine.id }); }
      assert.ok(u.pathname.endsWith(`/file-${email}`));
      if (q.method() === "PATCH") { mine.body = JSON.parse(q.postData()); return json({ id: mine.id }); }
      return json(mine.body);
    });
    d.open = async (url = start) => {
      const page = await context.newPage(); page.setDefaultTimeout(8000); page.problems = [];
      page.on("pageerror", e => page.problems.push(e.message));
      page.on("console", m => { if (/Content Security Policy/.test(m.text())) page.problems.push(m.text()); });
      await page.goto(url); return page;
    };
    d.login = async (page, account, stay = false) => { d.account = account; await page.waitForSelector(".gsi"); if (stay) await page.check(".signin [type=checkbox]"); await page.click(".gsi"); };
    d.kept = page => page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]));
    return d;
  }
  const has = (page, text) => page.waitForSelector(`text=${text}`), tab = (page, name) => page.click(`#tabs a:text-is("${name}")`), out = async page => { await page.click("#out"); await page.waitForSelector(".gsi"); };
  const screen = page => page.evaluate(() => document.body.innerText);
  const shot = async (page, name) => { if (shots) await page.screenshot({ path: path.join(shots, `staff-${name}.png`), fullPage: true }); };
  const fits = async (page, name) => {
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name}: too wide`);
    assert.deepEqual(await page.$$eval("button, a, summary, select", all => all.filter(b => b.offsetParent && (b.getBoundingClientRect().height < 43.5 || b.getBoundingClientRect().width < 43.5)).map(b => b.textContent)), [], name);
  };
  const p = w.people, pages = [];
  /** The home screen comes first for everybody (#398), and everything is one press from there. */
  const passed = async page => { await page.waitForSelector(".menu"); await tab(page, "업무현황"); await page.waitForSelector(".menu", { state: "detached" }); }, item = (page, name) => page.click(`.menu .item:has(strong:text-is("${name}"))`);

  // The same start address on every device: a sign-in, and the work is there. Nothing to paste, nothing to install.
  const phone = await device(390), a = await phone.open(); pages.push(a);
  await a.waitForSelector(".gsi"); await shot(a, "signin"); await fits(a, "sign-in");
  assert.equal(await a.locator("input:not([type=checkbox]), textarea").count(), 0);
  await phone.login(a, p.a, true);
  await a.waitForSelector(".menu"); await shot(a, "home"); await fits(a, "home");
  assert.deepEqual(await a.$$eval(".menu strong", l => l.map(x => x.textContent)), ["경영지원 업무현황", "업무현황", "업무 요청", "공동 일정", "내 일지"]);
  // The shared ledger: one press, the ledger's own page over the whole window, this person's department only, and the sheet as it is when it is asked again.
  const requests = Object.values(w.books["SYNTHETIC-REQUESTS-000001"])[0];
  const desk = "경영지원 업무현황"; await item(a, desk);
  const board = a.frameLocator(".whole iframe"), ledger = board.frameLocator("#full iframe"); await board.locator("#open").getByText("가상 전구 교체").waitFor(); await shot(a, "board");
  const said = async f => { const text = await f.locator("body").innerText(); assert.ok(!/가상 의자|가명|비밀|0001|070|서버 자동|자동 확인은 꺼져|시트 열기/.test(text), text); return text; };
  assert.ok(!/내선번호|전화할/.test(await said(board)));
  // The whole ledger is behind the board's own button, and the way back leads to the board.
  await board.locator("#all").click(); await ledger.getByText("가상 전구 교체").first().waitFor(); await shot(a, "board-ledger"); await said(ledger);
  await ledger.locator("#list summary").first().click(); assert.ok(!/담당|비고|원본 위치|신청자/.test(await ledger.locator("#list dl").first().innerText()));
  for (const width of [344, 690, 1280, 390]) { await a.setViewportSize({ width, height: 860 }); for (const f of [board, ledger]) assert.ok(await f.locator("html").evaluate(h => h.scrollWidth <= innerWidth), `board ${width}`); }
  await board.locator("#back").click(); await board.locator("#full").waitFor({ state: "hidden" });
  requests.push(["3", "2026-12-30", "가상 1부서", "가명 셋", "가상 새 요청", "1층", "비밀 상세 셋", "신청중", "0003"]); await board.locator("#again").click(); await board.locator("#open").getByText("가상 새 요청").waitFor(); requests.pop();
  assert.ok(!/가상|가명/.test(await phone.kept(a)), "the ledger keeps nothing either");
  await a.goBack(); await a.waitForSelector(".menu"); await item(a, desk); await board.locator("#open").getByText("가상 전구 교체").waitFor(); await a.click(".whole > .up"); await a.waitForSelector(".menu");
  await item(a, "업무현황");
  await has(a, "가상 전구 교체");
  assert.deepEqual(await a.$$eval("#tabs a", l => l.map(x => x.textContent)), ["홈", "업무현황", "업무 요청", "공동 일정", "내 일지"]);
  assert.ok(!/가상 의자|가명|비밀|비공개 바로가기/.test(await screen(a)));
  await shot(a, "status");
  assert.ok(!/가상|직원|gmail/.test(await phone.kept(a)), "nothing about work is kept on the device");
  // Closed and opened again without the address, and in a second window.
  await a.close();
  const a2 = await phone.open(`${site}/staff/`); pages.push(a2);
  await passed(a2); await has(a2, "가상 전구 교체");
  assert.ok(a2.url().endsWith(`#${GATE}`));

  // A request, once, on the staff's phone. The administrator sees it on another device.
  await tab(a2, "업무 요청"); await a2.fill("form input >> nth=0", "가상 콘센트 점검"); await a2.click("text=요청 등록"); await has(a2, "등록했습니다."); await shot(a2, "request");
  const laptop = await device(1280), o = await laptop.open(); pages.push(o);
  await laptop.login(o, p.owner, true);
  // A new device, the same start address, the approved account: the home screen, and one press to the ledger and to 이과장. Nothing to paste or register, and Claude is not asked.
  await o.waitForSelector(".menu"); await shot(o, "home-owner"); await fits(o, "owner home");
  assert.equal(await o.locator('.item:has-text("이과장")').getAttribute("href"), "https://script.google.com/macros/s/SYNTHETIC-DAYS/exec");
  await item(o, desk); await o.waitForSelector(".whole.shown"); await shot(o, "ledger");
  assert.deepEqual(await o.locator(".whole iframe").evaluate(f => [f.src, f.getBoundingClientRect().width]), ["https://script.google.com/macros/s/SYNTHETIC-LEDGER/exec?v=ledger", 1280]);
  assert.equal(await o.locator("header, nav, input, textarea").filter({ visible: true }).count(), 0);
  await o.click(".whole > .up"); await o.waitForSelector(".menu");
  await item(o, desk); await o.waitForSelector(".whole.shown"); await o.goBack(); await o.waitForSelector(".menu"); // the device's own way back
  await item(o, "직원이 보는 현황판"); await o.frameLocator(".whole iframe").locator("#open").getByText("가상 전구 교체").waitFor(); await o.goBack(); await o.waitForSelector(".menu");
  await o.reload(); await passed(o);
  await has(o, "가상 콘센트 점검"); await has(o, "가상 전구 교체"); await shot(o, "owner");
  assert.equal(await o.locator("a[href*='claude.ai']").count(), 0);
  assert.ok(!(await laptop.kept(o)).includes("SYNTHETIC-LEDGER"), "the owner's addresses are shown, not kept on the device");
  // The other apps, at the shared address, cannot see the sign-in. The same page there refuses: no button, no question to the server, and what an earlier version kept is gone.
  const front = await laptop.open(`${home}#status`); await front.waitForSelector("main");
  assert.ok(!/session|gate/.test(await laptop.kept(front)));
  await front.evaluate(() => { for (const box of [localStorage, sessionStorage]) { box.setItem("ab-workspace.session", "SYNTHETIC-OLD"); } localStorage.setItem("ab-workspace.gate", "SYNTHETIC-GATE-0123456789"); localStorage.setItem("ab-workspace.links", "{}"); });
  const asked = w.calls.length;
  await front.goto(`${home}staff/#${GATE}`); await has(front, "이 주소에서는 로그인하지 않습니다"); await shot(front, "closed"); await fits(front, "closed"); await front.waitForTimeout(200);
  assert.deepEqual([await front.locator(".gsi, input, #view a").count(), w.calls.length, await laptop.kept(front)], [0, asked, '[{"ab-workspace.links":"{}"},{}]']);
  await front.goto(`${home}staff/setup.html`); await front.waitForFunction(() => document.getElementById("version").textContent);
  // The installation page: nothing to copy before the names are there, every link for that organization, and the code carries what was typed.
  const copies = () => front.$$eval("[data-copy]:enabled", l => [...new Set(l.map(b => b.dataset.copy))].sort());
  assert.deepEqual(await copies(), ["manifest"]); assert.equal(await front.locator("[data-link][href]").count(), 0);
  for (const wrong of ["hansom81-art", "한글", "a b", "-x"]) { await front.fill("#org", wrong); assert.deepEqual(await copies(), ["manifest"], wrong); }
  await front.fill("#org", "https://github.com/Synthetic-Org/"); await front.fill("#client", CLIENT); assert.ok(!(await copies()).includes("code")); await front.fill("#owner", "Owner@Gmail.com"); assert.ok((await copies()).includes("code"));
  const hrefs = Object.fromEntries(await front.$$eval("[data-link]", l => l.map(a => [a.dataset.link, a.href]))), file = new URL(hrefs.file);
  assert.deepEqual([hrefs.check, file.pathname, file.searchParams.get("filename")], ["https://synthetic-org.github.io/staff/", "/synthetic-org/synthetic-org.github.io/new/main", ".github/workflows/site.yml"]);
  assert.equal(file.searchParams.get("value"), fs.readFileSync(path.join(__dirname, "../prototypes/staff-gate/site.yml"), "utf8"));
  await front.evaluate(() => { navigator.clipboard.writeText = async t => { self.copied = t; }; }); await front.click("[data-copy=code]"); await has(front, "복사했습니다.");
  assert.ok((await front.evaluate(() => self.copied)).includes(`const GIVEN = {"home":"https://synthetic-org.github.io","owner":"owner@gmail.com","clientId":"${CLIENT}"};`));
  // The owner's ledger with the address put in: still a program, changed nowhere else, and both the board and the ledger in it know the address.
  await front.click("[data-copy=ledger]"); const given = await front.evaluate(() => self.copied), plain = await front.evaluate(async () => (await import("../alert/code.js")).code);
  new (require("node:vm").Script)(given);
  assert.ok(given.includes("INSIDE = [HOME, 'https://synthetic-org.github.io'].includes(TOP);") && !given.includes("INSIDE = TOP === HOME;"));
  assert.equal(given.replaceAll("INSIDE = [HOME, 'https://synthetic-org.github.io'].includes(TOP);", "INSIDE = TOP === HOME;").replace(/(ledger: \\+"shown\\+" \}, )TOP\)/g, "$1HOME)"), plain);
  // And it serves the same page as build.board(site=…), which tests/hosted_ledger.browser.cjs opens inside that address, the board first and the ledger behind it.
  const served = require("node:vm").runInNewContext(`${/^const LEDGER = .*$/m.exec(given)[0]}\nLEDGER`), built = execFileSync("python3", ["-c", "import sys; sys.path.insert(0, 'prototypes/live-ledger'); import build; sys.stdout.buffer.write(build.board(site='https://synthetic-org.github.io').encode())"], { cwd: path.join(__dirname, ".."), maxBuffer: 1e8 }).toString();
  const bare = text => text.replace(/\\*["']https:\/\/synthetic-org\.github\.io\\*["']/g, "SITE"); assert.ok(served.includes("‹ 현황판") && served.includes("synthetic-org")); assert.equal(bare(served), bare(built));
  await front.reload(); assert.equal(await front.inputValue("#org"), "synthetic-org"); assert.equal(await front.inputValue("#owner"), ""); assert.ok(!/gmail|googleusercontent/.test(await laptop.kept(front)) && !front.url().includes("gmail"));
  assert.deepEqual(front.problems, []); await front.close();

  // The shared menu: the owner adds it on the laptop, and it is on the staff's phone without anybody doing anything there. What somebody is typing stays.
  w.books["SYNTHETIC-EXTENSIONS-00001"] = { 내선: [["부서", "내선", "비고"], ["가상 1부서", "1001", "비밀 메모"], ["가상 2부서", "1002", ""]] };
  const look1 = page => page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await tab(a2, "업무 요청"); await a2.fill("form input >> nth=0", "가상 적던 글");
  await tab(o, "관리"); await o.click("text=공용 메뉴 추가"); const menu = o.locator(".shared-menu form");
  await menu.getByLabel("메뉴 이름").fill("내선표"); await menu.getByLabel("주소").fill("https://script.google.com/macros/s/SYNTHETIC-DAYS/exec"); await menu.getByLabel("종류").selectOption("link"); await menu.locator("[type=submit]").click(); await has(o, "소유자 전용이거나");
  await menu.getByLabel("종류").selectOption("table"); await menu.getByLabel("주소").fill("https://docs.google.com/spreadsheets/d/SYNTHETIC-EXTENSIONS-00001/edit"); await menu.getByLabel(/보여 줄 열/).fill("부서, 내선"); await fits(o, "menu form"); await shot(o, "menu-form"); await menu.locator("[type=submit]").click(); await has(o, "직원이 따로 할 일 없이");
  await look1(a2); await a2.waitForTimeout(150); assert.equal(await a2.inputValue("form input >> nth=0"), "가상 적던 글");
  await tab(a2, "홈"); await item(a2, "내선표"); await has(a2, "1002"); await shot(a2, "table"); await fits(a2, "table");
  assert.ok(!/비밀|SYNTHETIC-EXT/.test(await a2.content())); assert.equal(await a2.locator("#view input:not([type=search]), #view textarea, #view form").count(), 0, "only to read");
  await a2.fill("[type=search]", "1002"); await a2.waitForFunction(() => document.querySelectorAll("#view li").length === 1);
  // A column taken out, and another tab, while the staff has the table open: what was taken out goes from that screen at its next look, under the same name.
  const change = async (label, value) => { await o.click("[aria-label='내선표 메뉴 고치기']"); await menu.getByLabel(label).fill(value); await menu.locator("[type=submit]").click(); await menu.waitFor({ state: "detached" }); await look1(a2); };
  await change(/보여 줄 열/, "부서"); await a2.waitForFunction(() => document.querySelectorAll("#view li").length === 2 && !/내선|100[12]/.test(document.querySelector("#view ul").textContent));
  w.books["SYNTHETIC-EXTENSIONS-00001"]["새 탭"] = [["부서"], ["가상 9부서"]];
  await change("탭 이름", "새 탭"); await a2.waitForFunction(() => /^가상 9부서$/.test(document.querySelector("#view ul")?.textContent));
  await a2.goBack(); await a2.waitForSelector(".menu");
  await o.click("[aria-label='내선표 메뉴 고치기']"); await o.click("text=메뉴에서 빼기"); await o.click("text=정말 빼기"); await has(o, "뺐습니다"); await look1(a2); await a2.waitForSelector('.item:has-text("내선표")', { state: "detached" });

  // A screen made by Claude: the owner registers the file and the columns once. On the staff's phone it fills the window, follows the sheet, and can neither read the sign-in nor send anything.
  w.books["SYNTHETIC-EXTENSIONS-00001"]["새 탭"] = [["부서", "건수", "비고"], ["가상 1부서", "3", "비밀 메모"]];
  const art = `<!DOCTYPE html><title>가상</title><style>h1{color:green}</style><h1>가상 현황판</h1><p id="v"></p><p id="t"></p><script>const draw=()=>{document.getElementById("v").textContent=workspace.data.rows.map(r=>r.join(" ")).join(", ")};draw();addEventListener("workspace",draw);
    (async()=>{const out=[];try{out.push(String(parent.document))}catch{out.push("문서 거부")}try{out.push(localStorage.length)}catch{out.push("저장소 거부")}try{await fetch("https://example.com/");out.push("보냄")}catch{out.push("전송 거부")}document.getElementById("t").textContent=out.join()})()</script>`;
  await o.click("text=공용 메뉴 추가"); await menu.getByLabel("메뉴 이름").fill("가상 현황판"); await menu.getByLabel("종류").selectOption("page"); await menu.locator("[type=file]").setInputFiles({ name: "a.html", mimeType: "text/html", buffer: Buffer.from(art) });
  await menu.getByLabel("주소").fill("https://docs.google.com/spreadsheets/d/SYNTHETIC-EXTENSIONS-00001/edit"); await menu.getByLabel("탭 이름").fill("새 탭"); await menu.getByLabel(/보여 줄 열/).fill("부서, 건수"); await fits(o, "page form"); await shot(o, "page-form"); await menu.locator("[type=submit]").click(); await has(o, "직원이 따로 할 일 없이");
  await look1(a2); await a2.clock.install(); await item(a2, "가상 현황판"); const made1 = a2.frameLocator(".whole iframe"); await made1.getByText("가상 1부서 3").waitFor(); await made1.getByText("문서 거부,저장소 거부,전송 거부").waitFor(); await shot(a2, "artifact");
  w.books["SYNTHETIC-EXTENSIONS-00001"]["새 탭"][1][1] = "4"; await a2.clock.runFor(61000); await made1.getByText("가상 1부서 4").waitFor(); assert.ok(!/비밀/.test(await made1.locator("body").innerText()));
  a2.problems.splice(0, a2.problems.length, ...a2.problems.filter(p => !/example\.com/.test(p))); // the refusal that was asked for
  await o.click("[aria-label='가상 현황판 메뉴 고치기']"); await menu.getByLabel("볼 수 있는 사람").selectOption("own"); await menu.locator("[type=submit]").click(); await menu.waitFor({ state: "detached" }); await look1(a2); await a2.waitForSelector(".menu"); assert.equal(await a2.locator('.item:has-text("가상 현황판")').count(), 0);

  // Installed as an app: the manifest is there on the approved address, with its icons, and opens this screen. On an iPhone the shortcut itself keeps the address.
  const manifest = await a2.evaluate(async () => { const l = document.querySelector("link[rel=manifest]"), r = await new Promise(done => { const x = document.createElement("a"); x.href = l.href; done(x.href); }); return r; });
  assert.equal(manifest, `${site}/staff/app.webmanifest`);
  const session1 = await phone.context.newCDPSession(a2), app = await session1.send("Page.getAppManifest"), parsed = JSON.parse(app.data);
  assert.deepEqual([app.errors, parsed.start_url, parsed.scope, parsed.display], [[], "./", "./", "standalone"]);
  for (const icon of parsed.icons) assert.ok(fs.existsSync(path.join(made, "staff", icon.src)), icon.src);
  const iphone = await device(390, { userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)" }), ip = await iphone.open(); await ip.waitForSelector(".gsi"); assert.equal(await ip.locator("link[rel=manifest]").count(), 0); assert.ok(ip.url().endsWith(`#${GATE}`)); await ip.close();
  await a2.evaluate(() => { const e = new Event("beforeinstallprompt", { cancelable: true }); e.prompt = () => { self.asked = true; }; dispatchEvent(e); });
  await a2.click("text=이 기기에 앱으로 설치"); assert.ok(await a2.evaluate(() => self.asked));

  // Two people at one schedule, and permissions that change while the page is open.
  await tab(a2, "공동 일정"); await a2.waitForSelector(".planner"); await a2.click("#new"); await a2.fill("dialog input >> nth=0", "가상 회의"); await a2.click("dialog [type=submit]");
  await a2.waitForFunction(() => !document.querySelector("dialog").open);
  await tab(o, "공동 일정"); await o.waitForSelector("text=가상 회의"); await shot(o, "plan");
  // A schedule written elsewhere under this person's name: only the administrator can change it, and says there whose it is.
  w.books[PLANS]["기록"].push(["op-elsewhere-1", "ev-elsewhere-1", "등록", new Date().toISOString(), "직원 가", "GPT 글", "", "가상 외부 일정", "기타", ...Array(2).fill(new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10)), "직원 가", "", "", "예정", ""]);
  const look = async page => { await tab(page, "업무현황"); await tab(page, "공동 일정"); await page.click(".day:not(.soon) [data-event=ev-elsewhere-1]"); await page.waitForSelector("dialog[open]"); };
  await look(a2); await has(a2, "등록한 사람, 담당자, 관리자만"); assert.equal(await a2.locator("dialog .tie").count(), 0); await a2.click("dialog >> text=닫기");
  await look(o); await o.click("dialog .tie summary"); await o.selectOption("dialog .tie select >> nth=1", { label: "직원 가" }); await fits(o, "tie"); await shot(o, "tie"); await o.click("text=계정 연결 저장"); await has(o, "계정을 연결했습니다."); await o.click("dialog >> text=닫기");
  await look(a2); await a2.click("dialog >> text=완료로"); await has(a2, "저장했습니다."); await a2.click("dialog >> text=닫기");
  // Chosen in the form: the account goes along with the name.
  await o.click("#new"); await o.fill("dialog input >> nth=0", "가상 맡긴 일"); await o.selectOption("dialog label:has-text('담당') select", "직원 가"); await o.click("dialog [type=submit]"); await o.waitForFunction(() => !document.querySelector("dialog").open);
  assert.equal(w.books.BOOK["일정 계정"].at(-1)[4], w.member("직원 가").id);
  const seen = page => page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  w.edit("직원 가", { can: ["request", "status", "journal"] });
  await seen(a2); await a2.waitForSelector(".planner", { state: "detached" });
  assert.ok(!(await screen(a2)).includes("가상 회의"));
  w.edit("직원 가", { can: ["request", "status", "plan", "journal"] });

  // The journal is in the person's own Drive: it never goes to the shared server, and another account's Drive is refused.
  await seen(a2); await tab(a2, "내 일지"); await a2.click("text=내 일지 열기"); await a2.fill("form textarea", "가상 일지 내용"); await a2.click("form [type=submit]"); await has(a2, "저장했습니다."); await shot(a2, "journal");
  assert.equal(phone.hint, p.a.email); assert.equal(await a2.evaluate(() => self.scope), "https://www.googleapis.com/auth/drive.file");
  assert.equal(drives[p.a.email].body.entries[0].text, "가상 일지 내용");
  assert.ok(!w.calls.concat(JSON.stringify(w.books), JSON.stringify(w.props)).some(t => t.includes("가상 일지")));
  await tab(o, "내 일지"); await o.click("text=내 일지 열기"); await o.waitForSelector("form textarea");
  assert.ok(!(await screen(o)).includes("가상 일지 내용"));
  await tab(o, "업무현황"); await tab(o, "내 일지"); laptop.drive = p.a; await o.click("text=내 일지 열기"); await has(o, "로그인한 계정과 다른 Google 계정"); laptop.drive = null;
  assert.ok(!(await screen(o)).includes("가상 일지 내용"));

  // Accounts, the start address and the connections, by the owner.
  await tab(o, "관리"); await o.waitForSelector(".qr"); assert.equal(await o.textContent(".start"), start); await shot(o, "admin"); await fits(o, "admin");
  await o.click("text=직원 등록"); await o.fill(".staff-form [type=email]", "staff-c@gmail.com"); await o.fill(".staff-form input >> nth=1", "직원 다"); await shot(o, "member"); await o.click(".staff-form [type=submit] >> nth=0"); await has(o, "승인됨, 첫 로그인 전");
  assert.equal(w.member("직원 다").scope, "all"); // the shared ledger, as the screen says before it is saved

  // A shared PC: not approved → nothing. Staff A, then out, then staff B: no trace of A by going back, or of the owner's links.
  const pc = await device(1280), s = await pc.open(); pages.push(s);
  await pc.login(s, p.stranger); await has(s, "승인되지 않은 계정입니다"); await shot(s, "refused");
  assert.equal(await s.locator("#tabs a").count(), 0);
  await pc.login(s, p.a); await passed(s); await has(s, "가상 콘센트 점검"); await tab(s, "업무 요청"); await has(s, "내가 등록한 요청"); await tab(s, "업무현황");
  const session = await s.evaluate(() => sessionStorage.getItem("ab-workspace.session"));
  assert.ok(session && !(await s.evaluate(() => localStorage.getItem("ab-workspace.session"))));
  const twin = await pc.open("about:blank"); await twin.close();
  await out(s);
  assert.ok(!/가상|직원 가|staff-a/.test(await screen(s)) && !(await pc.kept(s)).includes(session));
  assert.equal(w.post("me", { session }).code, "login");
  for (let i = 0; i < 2; i++) { await s.goBack().catch(() => {}); await s.waitForTimeout(150); assert.ok(!/가상 |staff-a/.test(await screen(s))); }
  await s.goto(start); await s.reload();
  await pc.login(s, p.b); await passed(s); await has(s, "본인이 등록한 요청"); await has(s, "staff-b@gmail.com");
  assert.ok(!/가상 콘센트|staff-a/.test(await screen(s)));
  // Staff B's journal on the PC that staff A used: their own, still empty, and A's file stays as it was.
  const kept = JSON.stringify(drives[p.a.email]);
  await tab(s, "내 일지"); await s.click("text=내 일지 열기"); await s.fill("form textarea", "가상 나의 일지"); await s.click("form [type=submit]"); await has(s, "저장했습니다.");
  assert.ok(!(await screen(s)).includes("가상 일지 내용")); assert.deepEqual([pc.hint, JSON.stringify(drives[p.a.email]), drives[p.b.email].body.entries.length], [p.b.email, kept, 1]);
  await tab(s, "업무현황");
  // Away to another site and back: the page is not shown from the browser's memory.
  await s.goto(start); await has(s, "staff-b@gmail.com"); await s.goto(home); w.edit("직원 나", { on: false }); await s.goBack();
  await s.waitForSelector(".gsi"); assert.ok(!(await screen(s)).includes("staff-b"));

  // The browser may keep the page itself for going back: it is emptied when it is left, and asks the server again when it is shown.
  w.edit("직원 나", { on: true });
  await pc.login(s, p.a); await passed(s); await has(s, "가상 콘센트 점검");
  await s.evaluate(() => dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }))); assert.ok(!/가상 |staff-a/.test(await screen(s)));
  await s.evaluate(() => dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }))); await passed(s); await has(s, "가상 콘센트 점검"); await out(s);

  // An answer that comes after signing out and in again belongs to nobody.
  await pc.login(s, p.a); await passed(s); await has(s, "가상 콘센트 점검");
  let free; pc.slow = new Promise(done => { free = done; });
  await s.click("text=새로 고침"); await out(s); await pc.login(s, p.b); await has(s, "staff-b@gmail.com"); free(); await s.waitForTimeout(200);
  assert.ok(!(await screen(s)).includes("가상 콘센트"));
  // Two windows of one browser: signing out in one signs out the other.
  await out(s); await pc.login(s, p.a, true); await passed(s); await has(s, "가상 콘센트 점검");
  const second = await pc.open(); await passed(second); await has(second, "가상 콘센트 점검"); await out(s); await second.waitForSelector(".gsi"); assert.ok(!(await screen(second)).includes("가상 콘센트"));

  // Stopped while the page is open: it empties itself at the next look. Without a connection it is covered, and comes back with it.
  await tab(a2, "업무현황"); await has(a2, "가상 콘센트 점검");
  phone.offline = true; for (let i = 0; i < 3; i++) { await seen(a2); await a2.waitForTimeout(80); }
  await a2.waitForSelector("#view", { state: "hidden" }); phone.offline = false; await seen(a2); await a2.waitForSelector("#view:not([hidden])"); await has(a2, "가상 콘센트 점검");
  w.edit("직원 가", { on: false }); await seen(a2); await a2.waitForSelector(".gsi"); assert.ok(!/가상 콘센트|staff-a/.test(await screen(a2)));
  await phone.login(a2, p.a); await has(a2, "승인되지 않은 계정입니다");

  // The whole service stopped by the owner: an open screen empties at the next look and says so. Open again: a new sign-in is needed.
  await tab(o, "업무현황"); await has(o, "가상 콘센트 점검"); w.halt(); await seen(o); await has(o, "잠시 멈췄습니다"); await shot(o, "halted");
  assert.ok(!/가상 |gmail/.test(await screen(o))); assert.ok(!(await laptop.kept(o)).includes("session"));
  w.props.access = "모든 사용자"; await o.click("text=다시 시도"); await laptop.login(o, p.owner, true); await passed(o); await has(o, "가상 콘센트 점검"); w.owner = await o.evaluate(() => localStorage.getItem("ab-workspace.session"));

  await out(o);
  // Another start address does not quietly replace the known one. No address: no field to paste one either.
  const fake = await laptop.open(`${site}/staff/#ANOTHER-GATE-ANOTHER-GATE`); await has(fake, "시작 주소가 바뀌었습니다"); assert.equal(await fake.locator(".gsi").count(), 0); await fake.click("text=쓰던 주소로 열기"); await fake.waitForSelector(".gsi");
  const blank = await (await device(344)).open(`${site}/staff/`); await has(blank, "시작 주소로 열어 주세요"); assert.equal(await blank.locator("input").count(), 0);
  pages.push(fake, blank);

  // Every screen at every width, light and dark, and with text twice as large.
  for (const [name, width, extra] of [["344", 344], ["690", 690], ["960", 960], ["dark", 390, { colorScheme: "dark" }], ["large", 344]]) {
    const d = await device(width, extra), page = await d.open(); pages.push(page);
    if (name === "large") await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
    d.refuse = name === "344"; await d.login(page, p.owner);
    if (d.refuse) { await item(page, desk); await page.waitForSelector(".whole .waiting"); await fits(page, "ledger waiting"); await page.click(".whole > .up"); }
    await has(page, "나만 보는 자료");
    for (const t of ["홈", "업무현황", "업무 요청", "공동 일정", "내 일지", "관리"]) { await tab(page, t); await page.waitForSelector(".head"); await page.waitForTimeout(60); await fits(page, `${name} ${t}`); }
    await shot(page, `admin-${name}`);
    await page.goto(`${home}staff/setup.html`); await fits(page, `${name} setup`); if (name === "344") await shot(page, "setup");
  }
  for (const page of pages) assert.deepEqual(page.problems, []);
  assert.deepEqual(missing.filter(u => u !== "/favicon.ico"), [], "everything the screen needs is on its own address");
  await browser.close(); server.close(); own.close(); fs.rmSync(path.dirname(made), { recursive: true });
  console.log("ok");
})().catch(error => { console.error(error); process.exit(1); });
