// The page of the private work records in a browser, over the real server code and one sheet. Every record is made up.
// Run by tests/test_work_records.py. SHOTS=<directory> also saves screenshots.
const assert = require("node:assert/strict");
const { chromium } = require("playwright");
const { world, OWNER, OTHER } = require("./shared_schedule_world.cjs");
const shots = process.env.SHOTS;

(async () => {
  const S = await import("../docs/workspace/schedule.js"), demo = (await import("../docs/workspace/recorddemo.js")).default, R = await import("../docs/workspace/records.js");
  const w = world("work-records"), browser = await chromium.launch();
  w.as(OWNER).setup();
  let cut = false; // the answer is lost after the server has done its work
  async function open(email, width, query = {}) {
    const context = await browser.newContext({ viewport: { width, height: 860 }, locale: "ko-KR", timezoneId: "America/New_York", deviceScaleFactor: shots ? 2 : 1 }), page = await context.newPage();
    page.setDefaultTimeout(8000);
    page.problems = [];
    page.on("pageerror", e => page.problems.push(e.message));
    await page.exposeFunction("serve", (name, args) => {
      try { const out = w.as(email)[name](...args); if (cut && name === "recordSave") { cut = false; return { error: "NetworkError" }; } return { out }; } catch (e) { return { error: e.message }; }
    });
    await page.addInitScript(() => {
      const run = (good, bad) => new Proxy({}, { get: (_, name) => name === "withSuccessHandler" ? f => run(f, bad) : name === "withFailureHandler" ? f => run(good, f)
        : (...args) => { self.serve(name, args).then(r => (r.error ? bad(new Error(r.error)) : good(r.out))); } });
      self.google = { script: { run: run() } };
    });
    await page.route("https://script.example/", route => route.fulfill({ contentType: "text/html; charset=utf-8", body: w.as(email).doGet({ parameter: query }).html }));
    await page.goto("https://script.example/");
    return page;
  }
  const again = async p => { await p.evaluate(() => document.getElementById("again").click()); await p.waitForTimeout(200); };

  const stranger = await open(OTHER, 344);
  await stranger.waitForSelector("text=본인만 볼 수 있습니다");
  assert.equal(await stranger.locator(".records").count(), 0);

  // Empty: yesterday was not collected, and that is not called "no work".
  const now = S.seoul(Date.now()).slice(0, 10), yesterday = R.dayFrom("어제", now);
  const page = await open(OWNER, 344, { d: yesterday });
  await page.waitForSelector(".records");
  assert.match(await page.textContent(".day"), /수집 안 됨.*업무가 없었다는 뜻이 아닙니다/);
  // The daily collection arrives (as GPT writes it), then the same day again by hand: no second item.
  const body = JSON.parse(demo.find(d => d.id === "demo-1221-b").body), room = { ...body.room, title: `${Number(yesterday.slice(5, 7))}/${Number(yesterday.slice(8))}`, began: yesterday }, row = (id, how, more) => [id, yesterday, how, S.seoul(Date.now()), JSON.stringify({ ...body, room, ...more })];
  w.tabs["기록"].push(row("gpt-daily-1", "매일 예약", { result: "part", room: { ...room, only: false } }));
  await again(page);
  assert.match(await page.textContent(".day"), /일부만 수집.*대화방 확인 필요: 다른 대화방의 내용이 섞였을 수 있음/);
  w.tabs["기록"].push(row("gpt-hand-1", "날짜 입력", {}));
  await again(page);
  assert.match(await page.textContent(".day"), /검색 범위 수집/);
  assert.equal(await page.locator(".day > .list > li").count(), 6);
  assert.match(await page.textContent("#mode"), /지어낸 자료만/);
  // The shared schedule: waiting without it, registered once it is there.
  assert.match(await page.textContent(".day li:has(strong:text-is('수리 업체 방문'))"), /달력 대기/);
  w.other["SHARED-SCHEDULE-SYNTHETIC"] = { shared: new Set([OWNER]), tabs: { "기록": [Object.values(S.PLAN_COLUMNS)], "팀원": [["계정", "이름", "역할"], [OWNER, "팀원 A", "관리자"]] } };
  w.tabs["설정"][4][1] = "SHARED-SCHEDULE-SYNTHETIC";
  await again(page);
  assert.match(await page.textContent(".day li:has(strong:text-is('수리 업체 방문'))"), /달력 등록/);
  assert.equal(w.other["SHARED-SCHEDULE-SYNTHETIC"].tabs["기록"].length, 2);
  // Registered by opening the page: that is not shown as the timer's work (#373).
  assert.match(await page.textContent("#runs"), /실행 기록이 아직 없습니다/);
  w.as(OWNER).sync({ triggerUid: "1" }); await again(page);
  assert.match(await page.textContent("#runs"), /바뀐 것 없음.*자동으로 등록한 일정은 아직 없음/);
  // Correct one: a private number is refused and never written, offline is said, a lost answer writes one row.
  await page.click(".day summary >> text=수도꼭지 패킹 교체");
  await page.click(".day details[open] >> text=고치기");
  await page.fill("dialog textarea", "연락처 010-1234-5678");
  await page.click("dialog [type=submit]");
  await page.waitForSelector("dialog >> text=민감정보 의심");
  assert.equal(w.tabs["기록"].length, 3);
  await page.fill("dialog textarea", "교체 뒤 물이 멈춤");
  await page.context().setOffline(true);
  await page.click("dialog [type=submit]");
  await page.waitForSelector("dialog >> text=저장하지 않았습니다");
  await page.context().setOffline(false);
  cut = true;
  await page.click("dialog [type=submit]");
  await page.waitForSelector("dialog >> text=저장되었는지 확인하지 못했습니다");
  await again(page);
  assert.equal(await page.inputValue("dialog textarea"), "교체 뒤 물이 멈춤");
  await page.click("dialog [type=submit]");
  await page.waitForFunction(() => !document.querySelector("dialog").open);
  assert.equal(w.tabs["기록"].length, 4);
  assert.match(await page.textContent(".day"), /교체 뒤 물이 멈춤/);
  if (shots) await page.screenshot({ path: `${shots}/records-real-344.png`, fullPage: true });
  // A schedule that stopped is pointed out, and the name comes from the private settings.
  w.tabs["설정"][1][1] = "내 업무 수첩"; w.tabs["설정"][3][1] = R.dayFrom("그제", now);
  await again(page);
  assert.equal(await page.textContent("#name"), "내 업무 수첩");
  assert.match(await page.textContent(".records .notice"), /수집하지 않은 날 1일/);
  // The sheet cannot be reached any more: nothing stays on the screen.
  w.shared.delete(OWNER);
  await again(page);
  await page.waitForSelector("text=접근할 수 없습니다");
  assert.equal(await page.locator(".records").count(), 0);
  for (const p of [page, stranger]) { assert.deepEqual(p.problems, []); assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)); }
  await browser.close();
  console.log("work records browser checks passed");
})().catch(error => { console.error(error); process.exit(1); });
