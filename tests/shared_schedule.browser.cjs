// The page of the private shared schedule in two browsers, one for each made-up account, over the real server code and one sheet.
// Run by tests/test_shared_schedule.py. SHOTS=<directory> also saves screenshots.
const assert = require("node:assert/strict");
const { chromium } = require("playwright");
const { world, OWNER, MATE, OTHER } = require("./shared_schedule_world.cjs");
const shots = process.env.SHOTS;

(async () => {
  const S = await import("../docs/workspace/schedule.js"), w = world().team(), browser = await chromium.launch();
  let cut = false; // the answer is lost after the server has done its work
  async function open(email, width) {
    const context = await browser.newContext({ viewport: { width, height: 860 }, locale: "ko-KR", timezoneId: "America/New_York", deviceScaleFactor: shots ? 2 : 1 }); // the phone's own time zone must not matter
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    page.problems = [];
    page.on("pageerror", e => page.problems.push(e.message));
    await page.exposeFunction("serve", (name, args) => {
      try { const out = w.as(email)[name](...args); if (cut && name === "planSave") { cut = false; return { error: "NetworkError" }; } return { out }; } catch (e) { return { error: e.message }; }
    });
    await page.addInitScript(() => {
      const run = (good, bad) => new Proxy({}, { get: (_, name) => name === "withSuccessHandler" ? f => run(f, bad) : name === "withFailureHandler" ? f => run(good, f)
        : (...args) => { self.serve(name, args).then(r => (r.error ? bad(new Error(r.error)) : good(r.out))); } });
      self.google = { script: { run: run() } };
    });
    await page.route("https://script.example/", route => route.fulfill({ contentType: "text/html; charset=utf-8", body: w.as(email).doGet().html }));
    await page.goto("https://script.example/");
    return page;
  }
  const today = S.seoul(Date.now()).slice(0, 10), again = async p => { await p.click("#again"); await p.waitForTimeout(150); };
  const label = (p, d = today) => p.getAttribute(`[data-day="${d}"]`, "aria-label");
  const add = async (p, title) => { await p.click("#new"); await p.fill("dialog [maxlength='100'] >> nth=0", title); await p.click("dialog [type=submit]"); };
  const closed = p => p.waitForFunction(() => !document.querySelector("dialog").open);

  const stranger = await open(OTHER, 344);
  await stranger.waitForSelector("text=승인된 팀원만");
  assert.equal(await stranger.locator(".planner").count(), 0);

  const [one, two] = await Promise.all([open(OWNER, 1280), open(MATE, 344)]);
  await Promise.all([one, two].map(p => p.waitForSelector(".planner")));
  assert.match(await label(one), /오늘/); // Korea's today
  await add(one, "가상 회의");
  await closed(one);
  await again(two);
  assert.match(await label(two), /예정 가상 회의/);
  assert.match(await two.textContent("#plan-said"), /새 내용을 받았습니다/);

  // GPT adds by voice: both see it, with where it came from. An open form is not thrown away.
  await two.click("#new");
  await two.fill("dialog [maxlength='100'] >> nth=0", "적던 글");
  w.tabs["기록"].push(S.rowOf({ id: "gpt-voice-1", event: "gpt-plan-1", act: "add", at: S.seoul(Date.now()), by: "팀원 B", via: "voice", title: "음성 일정", kind: "leave", start: today, end: today, who: "팀원 B", state: "plan" }));
  await one.click("#again"); await one.waitForTimeout(150);
  await two.evaluate(() => document.getElementById("again").click());
  await two.waitForTimeout(150);
  assert.match(await label(one), /음성 일정/);
  assert.equal(await two.inputValue("dialog [maxlength='100'] >> nth=0"), "적던 글");
  assert.equal(await two.locator("dialog[open]").count(), 1);
  await two.click("dialog button >> text=취소");
  await one.click(".day >> text=음성 일정");
  assert.match(await one.textContent("dialog"), /GPT 음성/);
  if (shots) await one.screenshot({ path: `${shots}/real-1280.png` });
  await one.keyboard.press("Escape");

  // Both change the same one: the second is told, and nothing is overwritten.
  await one.click(".day >> text=음성 일정");
  await two.click(".day >> text=음성 일정");
  await one.click("dialog >> text=진행 중으로");
  await one.waitForSelector("dialog >> text=저장했습니다");
  await two.click("dialog >> text=완료로");
  await two.waitForSelector("dialog >> text=다른 사람이 먼저 고쳤습니다");
  assert.match(await two.textContent("dialog"), /진행 중/); // the newest is in front of the person before the next press
  await two.click("dialog >> text=닫기");
  assert.match(await label(two), /진행 중 음성 일정/);
  await one.keyboard.press("Escape");

  // Offline: not saved, not called saved, the words stay. Then a lost answer and a second press: one row.
  await two.context().setOffline(true);
  await add(two, "끊긴 일정");
  await two.waitForSelector("dialog >> text=저장하지 않았습니다");
  assert.equal(w.tabs["기록"].some(r => r.includes("끊긴 일정")), false);
  await two.context().setOffline(false);
  cut = true;
  await two.click("dialog [type=submit]");
  await two.waitForSelector("dialog >> text=저장되었는지 확인하지 못했습니다");
  await two.click("dialog [type=submit]");
  await closed(two);
  assert.equal(w.tabs["기록"].filter(r => r.includes("끊긴 일정")).length, 1);
  if (shots) await two.screenshot({ path: `${shots}/real-344.png`, fullPage: true });

  // Taken off the sheet while the page is open: what was shown goes away.
  w.shared.delete(MATE);
  await again(two);
  await two.waitForSelector("text=승인된 팀원만");
  assert.equal(await two.locator(".planner").count(), 0);
  for (const p of [one, two, stranger]) {
    assert.deepEqual(p.problems, []);
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
  await browser.close();
  console.log("shared schedule browser checks passed");
})().catch(error => { console.error(error); process.exit(1); });
