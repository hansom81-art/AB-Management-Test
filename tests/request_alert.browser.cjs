// The two screens and the notification itself, in a real Chromium. Every request is made up.
const assert = require("node:assert"), fs = require("node:fs"), http = require("node:http"), path = require("node:path");
// The small headless shell refuses notifications, so the full browser is started.
const { chromium } = require("playwright"), { world, ROOT } = require("./request_alert_world.cjs");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".webmanifest": "application/manifest+json" };
const APP = "https://script.google.com/macros/s/TEST_id-1/exec", SHOTS = process.env.SHOTS;
const HEAD = ["접수번호", "요청일", "요청부서", "요청자", "요청 내용", "위치", "상세 내용", "긴급도", "처리상태"];

(async () => {
  const site = http.createServer((q, a) => {
    const name = path.join(ROOT, "docs", decodeURIComponent(q.url.split("?")[0]).replace(/\/$/, "/index.html"));
    if (!fs.existsSync(name)) return a.writeHead(404).end();
    a.writeHead(200, { "Content-Type": TYPES[path.extname(name)] ?? "text/plain" }).end(fs.readFileSync(name));
  }).listen(0);
  const base = `http://localhost:${site.address().port}/workspace/alert/`;
  const browser = await chromium.launch({ channel: "chromium" }), problems = [];
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "ko-KR", timezoneId: "Asia/Seoul", deviceScaleFactor: SHOTS ? 2 : 1 });
  const watch = page => page.on("pageerror", e => problems.push(e.message)).on("console", m => m.type() === "error" && problems.push(m.text()));

  // The script's page, talking to the same Code.gs that Google would run.
  const w = world("2026-03-02T01:00:00Z");
  w.values = [HEAD, ["R-1", "2026-03-01", "부서 가", "직원 A", "전구 교체", "1층", "", "", "완료"], ["R-2", "2026-03-02", "부서 나", "직원 B", "의자 바퀴 수리", "2층", "", "", ""]];
  await context.exposeFunction("server", (name, args) => { try { return { ok: w.run(name, ...args) }; } catch (e) { return { no: e.message }; } });
  let latest = JSON.parse(fs.readFileSync(path.join(ROOT, "docs/workspace/alert/version.json"), "utf8"));
  const open = async (query = {}) => {
    const page = await context.newPage();
    watch(page);
    await page.addInitScript(() => {
      const runner = (ok, no) => new Proxy({}, { get: (_, name) => name === "withSuccessHandler" ? f => runner(f, no) : name === "withFailureHandler" ? f => runner(ok, f)
        : (...args) => { window.server(name, args).then(r => ("no" in r ? no(new Error(r.no)) : ok(r.ok))); } });
      window.google = { script: { run: runner() } };
    });
    await page.route(APP + "*", route => route.fulfill({ contentType: "text/html; charset=utf-8", body: w.code_("doGet")({ parameter: query }).html.replace("<head>", '<head><meta name="viewport" content="width=device-width, initial-scale=1">') }));
    await page.route("https://hansom81-art.github.io/**/version.json", route => (latest ? route.fulfill({ json: latest, headers: { "Access-Control-Allow-Origin": "*" } }) : route.abort()));
    await page.goto(APP);
    return page;
  };
  const fits = async (page, name) => {
    for (const width of [344, 430, 690, 960, 1280]) for (const size of ["100%", "200%"]) {
      await page.setViewportSize({ width, height: 844 });
      await page.evaluate(s => { document.documentElement.style.fontSize = s; }, size);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name} ${width} ${size}`);
    }
    await page.evaluate(() => { document.documentElement.style.fontSize = ""; });
    await page.setViewportSize({ width: 390, height: 844 });
    const small = await page.$$eval("button, a.button, input:not([type=checkbox]), select, summary, .check", all => all.filter(x => x.offsetParent && x.getBoundingClientRect().height < 43.5).map(x => x.outerHTML.slice(0, 80)));
    assert.deepEqual(small, [], name);
  };
  const shot = (page, name) => SHOTS && page.screenshot({ path: path.join(SHOTS, `${name}.png`) });

  let page = await open();
  await page.getByLabel("구글 시트 주소").fill("틀린 주소");
  await page.getByRole("button", { name: "시트 확인" }).click();
  await page.getByText("구글 시트의 주소를 붙여 넣어 주세요").waitFor();
  await page.getByLabel("구글 시트 주소").fill("https://docs.google.com/spreadsheets/d/1234567890abcdefghijklmn/edit#gid=7");
  await page.getByRole("button", { name: "시트 확인" }).click();
  await page.getByRole("heading", { name: "열 확인" }).waitFor();
  assert.equal(await page.locator("label", { hasText: /^요청 내용/ }).locator("select").inputValue(), "요청 내용");
  await fits(page, "연결");
  await page.getByRole("button", { name: "이 시트로 시작" }).click();
  await page.getByText("이미 있던 요청 2건은 알리지 않습니다").waitFor();
  assert.deepEqual(w.triggers.map(t => t.name), ["news", "tick"]);
  await page.close();

  // Registration on the phone. Headless Chromium has no push server, so only the subscription is replaced.
  const key = w.run("phoneLink").match(/key=([\w-]+)/)[1], phone = await context.newPage();
  watch(phone);
  await context.grantPermissions(["notifications"], { origin: new URL(base).origin });
  await phone.goto(base);
  await phone.getByRole("heading", { name: "처음 한 번 설치하기" }).waitFor();
  await context.grantPermissions(["notifications", "clipboard-read", "clipboard-write"], { origin: new URL(base).origin });
  await phone.getByRole("button", { name: "코드 복사", exact: true }).click();
  await phone.getByText("복사했습니다.").waitFor();
  assert.equal(await phone.evaluate(async () => (await navigator.clipboard.readText()) === (await import(new URL("code.js", location.href).href)).code), true);
  assert.match(await phone.textContent("#setup .version"), /코드 버전 [0-9a-f]{8}/);
  for (const [words, answer] of [["ParseError: Unexpected token =", /모두 지우고 붙여/], ["ReferenceError: Sheets is not defined", /설정 복사/], ["알 수 없는 말", /아는 오류가 아닙니다/]]) {
    await phone.locator("#trouble").fill(words);
    assert.match(await phone.textContent("#answer"), answer);
  }
  await phone.locator("#trouble").fill("ParseError: Unexpected token =");
  await fits(phone, "설치");
  await shot(phone, "setup");
  assert.ok(await phone.locator("#on").isHidden());
  const device = JSON.parse(Buffer.from(w.device(), "base64url"));
  await phone.addInitScript(d => { PushManager.prototype.subscribe = async options => { window.asked = options; return { toJSON: () => ({ endpoint: d.endpoint, keys: { p256dh: d.p256dh, auth: d.auth } }) }; }; }, device);
  await phone.goto("about:blank");
  await phone.goto(`${base}#key=${key}&app=${encodeURIComponent("https://script.google.com.example.com/macros/s/x/exec")}`);
  assert.ok(await phone.locator("#on").isHidden(), "another site's address is refused");
  await phone.goto("about:blank");
  await phone.goto(`${base}#key=${key}&app=${encodeURIComponent(APP)}`);
  await fits(phone, "알림 켜기");
  await shot(phone, "on");
  // Inside another app's browser the button would fail, so it is not offered.
  const inside = await browser.newContext({ userAgent: "Mozilla/5.0 (Linux; Android 16) Chrome/140 Mobile KAKAOTALK 26.1" }), chat = await inside.newPage();
  await chat.goto(`${base}#key=${key}&app=${encodeURIComponent(APP)}`);
  await chat.getByText("다른 브라우저로 열기").waitFor();
  assert.ok(await chat.locator("#on").isHidden());
  await inside.close();
  let landed;
  await phone.route(APP + "*", route => { landed = route.request().url(); return route.fulfill({ contentType: "text/html", body: "ok" }); });
  await phone.getByRole("button", { name: "알림 켜기" }).click();
  await phone.waitForURL(APP + "*");
  // Pressed again: a working registration is kept, a dead or foreign one is replaced and named, and with an earlier script nothing is renewed (#195).
  const again = await context.newPage(), registered = new URL(landed).searchParams.get("sub");
  watch(again);
  await again.route(APP + "*", route => { landed = route.request().url(); return route.fulfill({ contentType: "text/html", body: "ok" }); });
  await again.addInitScript(d => {
    if (location.hostname !== "localhost") return;
    const bytes = t => Uint8Array.from(atob(t.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
    const made = (endpoint, key) => ({ endpoint, options: { applicationServerKey: bytes(key).buffer }, unsubscribe: async () => true, toJSON: () => ({ endpoint, keys: { p256dh: d.p256dh, auth: d.auth } }) });
    const { old, oldKey } = JSON.parse(decodeURIComponent(location.search.slice(1)) || "{}");
    PushManager.prototype.getSubscription = async () => (old ? made(old, oldKey) : null);
    PushManager.prototype.subscribe = async o => made("https://fcm.googleapis.com/fcm/send/fresh", o.applicationServerKey);
  }, device);
  const old = "https://fcm.googleapis.com/fcm/send/old", mark = w.code_("idOf")(old), other = w.code_("web(publicKey(scalar(random(32))))");
  for (const [name, state, gone, endpoint, was] of [
    ["kept", { old, oldKey: key }, "&gone=", old, undefined], ["kept beside another dead one", { old, oldKey: key }, "&gone=AAAAAAAA", old, undefined],
    ["dead", { old, oldKey: key }, `&gone=AAAAAAAA,${mark}`, "https://fcm.googleapis.com/fcm/send/fresh", old],
    ["another key", { old, oldKey: other }, "&gone=", "https://fcm.googleapis.com/fcm/send/fresh", old],
    ["earlier script, first time on this phone", {}, "", "https://fcm.googleapis.com/fcm/send/fresh", undefined],
    ["earlier script, registration of another one", { old, oldKey: other }, "", "https://fcm.googleapis.com/fcm/send/fresh", old]]) {
    await again.goto("about:blank");
    await again.goto(`${base}?${encodeURIComponent(JSON.stringify(state))}#key=${key}&app=${encodeURIComponent(APP)}${gone}`);
    await again.getByRole("button", { name: "알림 켜기" }).click();
    await again.waitForURL(APP + "*");
    const got = JSON.parse(Buffer.from(new URL(landed).searchParams.get("sub"), "base64url"));
    assert.deepEqual([got.endpoint, got.was], [endpoint, was], name);
  }
  await again.goto("about:blank");
  await again.goto(`${base}?${encodeURIComponent(JSON.stringify({ old, oldKey: key }))}#key=${key}&app=${encodeURIComponent(APP)}`);
  await again.getByText("다시 등록하지 말고 아래 순서로").waitFor();
  assert.ok(await again.locator("#on").isHidden(), "the registration that causes the message cannot be repeated");
  assert.ok(await again.locator("#setup").isHidden(), "no new installation is offered");
  assert.equal(await again.locator("#back").getAttribute("href"), APP);
  await fits(again, "코드 바꾸기");
  await shot(again, "update");
  await again.goto("about:blank");
  await again.goto(`${base}#update`);
  await again.getByRole("heading", { name: "이미 설치한 코드 바꾸기" }).waitFor();
  assert.ok(await again.locator("#back").isHidden() && await again.locator("#setup").isHidden());
  await again.close();

  // Refused at once: the reason and one thing to do, and no button that sends the same registration again.
  w.code = 410;
  page = await open({ sub: w.device("refused") });
  await page.getByRole("button", { name: "등록하고 시험 알림 받기" }).click();
  await page.locator("#view .notice", { hasText: /방금 만든 등록.*410.*Chrome/ }).waitFor();
  assert.equal(await page.getByRole("button", { name: "등록하고 시험 알림 받기" }).count(), 0);
  await fits(page, "등록 거부");
  await shot(page, "refused");
  await page.close();
  w.code = 201;
  w.pushes.length = 0;

  page = await open({ sub: registered });
  assert.equal(w.pushes.length, 0, "nothing is registered before the tap");
  await page.getByRole("button", { name: "등록하고 시험 알림 받기" }).click();
  await page.getByText(/등록됨 ·.*Google 알림 서버가 받음/).waitFor();
  assert.deepEqual([w.pushes.at(-1).k, w.pushes.at(-1).url], ["test", device.endpoint]);
  await page.getByText("다음 할 일: 알림 서버까지는 갔습니다").waitFor();
  await page.locator("#health summary").click();
  await page.getByText("7개 중 6개 완료").waitFor();
  await page.locator("#running", { hasText: `코드 버전 ${latest.version}` }).getByText("바꿀 필요가 없습니다").waitFor();
  await fits(page, "설정");
  await shot(page, "settings");
  await page.close();
  // A newer code that matters is offered with a link; one that does not matter is not; no answer is said as it is.
  const current = latest;
  for (const [next, words, links] of [[{ version: "00000000", level: current.level + 1 }, "고친 코드가 있습니다", 1], [{ version: "00000000", level: current.level }, "바꿀 필요가 없습니다", 0], [null, "확인하지 못했습니다", 0]]) {
    latest = next;
    page = await open();
    await page.getByRole("button", { name: "설정" }).click();
    await page.locator("#running").getByText(words).waitFor();
    assert.equal(await page.locator("#running a").count(), links);
    if (links) { assert.match(await page.locator("#running a").getAttribute("href"), /alert\/#update$/); await fits(page, "새 코드"); }
    await page.close();
    if (!next) assert.match(problems.pop(), /ERR_FAILED/);
  }
  latest = current;

  // The real service worker receives what the script really sent.
  await phone.goto("about:blank");
  await phone.goto(base);
  const cdp = await context.newCDPSession(phone), found = new Promise(ok => cdp.on("ServiceWorker.workerRegistrationUpdated", e => e.registrations[0] && ok(e.registrations[0])));
  await cdp.send("ServiceWorker.enable");
  const { registrationId } = await found;
  const deliver = async m => { const { url, code, at, headers, claim, ...data } = m; await cdp.send("ServiceWorker.deliverPushMessage", { origin: new URL(base).origin, registrationId, data: typeof m === "string" ? m : JSON.stringify(data) });
    await phone.waitForTimeout(400); }; // Chromium drops a notification from its list when asked for the list while showing it
  const shown = () => phone.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications()).map(n => ({ title: n.title, body: n.body, tag: n.tag, stay: n.requireInteraction, silent: n.silent, vibrate: n.vibrate, data: n.data })));
  const until = async check => { for (let i = 0; i < 50; i++) { const list = await shown(); if (check(list)) return list; await phone.waitForTimeout(100); } throw new Error("notification missing " + JSON.stringify(await shown())); };
  w.values.push(["R-3", "2026-03-02", "부서 다", "직원 C", "화장실 누수", "3층 화장실", "세면대 아래에서 물이 샙니다.\n바닥이 미끄럽습니다.", "긴급", ""], ["R-4", "2026-03-02", "부서 라", "직원 D", "회의실 화면 연결 안 됨", "4층", "", "", ""]);
  const sent = w.pass(1);
  for (const m of sent) await deliver(m);
  const both = await until(l => l.length === 2);
  assert.deepEqual(both.map(n => n.title).sort(), ["긴급 업무 요청", "새 업무 요청"]);
  assert.doesNotMatch(JSON.stringify(both), /누수|직원|부서|회의실/);
  assert.ok(both.every(n => n.stay && n.vibrate.length && n.data.u === APP && n.data.g >= 1));
  await deliver({ ...sent[0], k: "again", c: 2 });
  await until(l => l.length === 2 && l.some(n => n.body.startsWith("2번째 알림"))); // replaced, not piled up
  await deliver({ ...sent[0], b: "시설 · 3층 누수" });
  await until(l => l.length === 2 && l.some(n => n.body === "시설 · 3층 누수"));
  await deliver({ k: "month" });
  await until(l => l.some(n => n.title === "월별 요청 탭을 확인해 주세요"));
  // An alert is enough for this phone to know where the owner's screen is: no new registration (#256).
  await phone.goto("about:blank");
  await phone.goto(base);
  await phone.getByRole("link", { name: "업무 요청 열기" }).waitFor();
  assert.equal(await phone.locator("#open").getAttribute("href"), APP);
  assert.ok(await phone.locator("#setup").isHidden());
  await fits(phone, "바로 열기");
  await deliver({ k: "day", n: 0 });
  await until(l => l.some(n => n.title.includes("정상 작동") && n.silent && !n.stay));
  await deliver("not json");
  await until(l => l.some(n => n.tag === "new"));
  await deliver({ ...sent[0], r: "evil", u: "https://example.com/" });
  assert.equal((await until(l => l.some(n => n.tag === "evil"))).find(n => n.tag === "evil").data.u, null);

  // What a tap opens, checked in the worker: opening a window needs a real tap that a test cannot make.
  const code = fs.readFileSync(path.join(ROOT, "docs/workspace/alert/sw.js"), "utf8"), on = {}, opened = [];
  new Function("self", "importScripts", code)({ requestDoor: { set: async () => {} }, releaseLog: { opened: async () => {} }, location: base + "sw.js", addEventListener: (k, f) => { on[k] = f; }, clients: { openWindow: u => opened.push(u) } }, () => {});
  const data = both.find(n => n.title.startsWith("긴급")).data;
  for (const d of [data, { u: null }]) on.notificationclick({ notification: { data: d, close() {} }, waitUntil() {} });
  assert.deepEqual([opened[0], opened[1]], [`${APP}?r=${data.r}&s=${data.s}&g=${data.g}`, base]);

  // A finished project: sent by the real script, kept by the real worker, and the address is made here whatever the message says (#211).
  w.news = { projects: [{ id: "sample-app", name: "가상 앱" }], events: [{ id: "sample-app-1-trial", project: "sample-app", version: "1", stage: "trial", line: "첫 시험판", at: "2026-03-02T00:00:00Z", until: "2026-03-09T00:00:00Z" }] };
  w.run("news");
  const release = w.pushes.at(-1);
  assert.equal(release.k, "app");
  await deliver({ ...release, url: "https://example.com/" });
  const app = (await until(l => l.some(n => n.tag === "app-sample-app"))).find(n => n.tag === "app-sample-app");
  assert.deepEqual([app.title, app.body, app.stay], ["가상 앱 시험판", "첫 시험판 (1) 눌러서 설치하거나 여세요.", true]);
  on.notificationclick({ notification: { data: app.data, close() {} }, waitUntil() {} });
  assert.equal(opened[2], new URL("../../install/?p=sample-app&e=sample-app-1-trial", base).href);
  await phone.addScriptTag({ url: new URL("../../install/log.js", base).href });
  const kept = await phone.evaluate(async () => { await self.releaseLog.got({ e: "sample-app-1-trial", p: "sample-app", got: 1 }); return self.releaseLog.all(); });
  assert.deepEqual([kept.length, kept[0].e, kept[0].got > 1], [1, "sample-app-1-trial", true], "the first arrival stays");
  await deliver({ ...release, p: "../evil" });
  await until(l => l.every(n => !JSON.stringify(n).includes("../evil")));
  await page_news();

  async function page_news() {
    const settings = await open();
    await settings.getByRole("button", { name: "설정" }).click();
    await settings.locator("#news", { hasText: "마지막 발송: 가상 앱 시험판" }).getByText("켜져 있습니다").waitFor();
    await settings.getByRole("button", { name: "프로젝트 알림 끄기" }).click();
    await settings.locator("#news").getByText("꺼져 있습니다").waitFor();
    assert.deepEqual(w.triggers.map(t => t.name), ["tick"]);
    await shot(settings, "news");
    await settings.getByLabel("알림에 신청 내용의 요지 보이기").check();
    await settings.getByLabel(/모든 새 요청을 근무시간 밖에도/).check();
    await settings.getByLabel(/더 보여도 되는 낱말/).fill("제세동기, 카드키");
    await settings.getByRole("button", { name: "알림 내용 저장" }).click();
    await settings.getByText("저장했습니다. 다음 알림부터").waitFor();
    const { preview, previewWords, newAnytime } = w.run("view").policy;
    assert.deepEqual([preview, previewWords, newAnytime], [true, ["제세동기", "카드키"], true]);
    await fits(settings, "알림 내용");
    if (SHOTS) await settings.locator("#preview").screenshot({ path: path.join(SHOTS, "preview.png") });
    w.run("setPolicy", { ...w.run("view").policy, preview: false, previewWords: [], newAnytime: false });
    await settings.close();
    w.pushes.length = 0;
  }

  // The tap leads to that request, which counts as read, and reading is not finishing.
  page = await open({ r: data.r, s: String(data.s), g: String(data.s + 1800) });
  await page.getByRole("heading", { name: "화장실 누수" }).waitFor();
  await page.getByText("확인함 · 처리 전").waitFor();
  assert.equal(w.run("view").receipts[0].g - w.run("view").receipts[0].s, 1800);
  await fits(page, "상세");
  await shot(page, "detail");
  assert.deepEqual([...new Set(w.pass(120).map(p => p.r))], [sent.find(p => p.r !== data.r).r], "only the unread one is repeated");
  await page.getByRole("button", { name: "처리 완료" }).click();
  await page.getByRole("button", { name: "처리 전으로 되돌리기" }).waitFor();
  await page.getByRole("button", { name: "목록" }).click();
  await page.getByRole("heading", { name: "미확인 1건" }).waitFor();
  await fits(page, "목록");
  await shot(page, "list");
  await page.emulateMedia({ colorScheme: "dark" });
  await shot(page, "dark");
  w.broken = "권한이 없습니다";
  w.pass(5);
  await page.getByRole("button", { name: "새로 고침" }).click();
  await page.getByText("시트를 읽지 못했습니다: 권한이 없습니다").waitFor();
  await page.close();
  assert.deepEqual(problems, []);
  await browser.close();
  site.close();
  console.log("ok");
})().catch(error => { console.error(error); process.exit(1); });
