// By day and by subject in the owner's private page (#397), over the real server code and one sheet. Every record is made up.
// Run by tests/test_work_records.py. SHOTS=<directory> also saves screenshots.
const assert = require("node:assert/strict");
const { chromium } = require("playwright");
const { world, OWNER, OTHER } = require("./shared_schedule_world.cjs");
const shots = process.env.SHOTS, HOME = "https://home.example/", APP = "https://script.example/";

(async () => {
  const R = await import("../docs/workspace/records.js"), demo = (await import("../docs/workspace/recorddemo.js")).default, gpt = require("../prototypes/work-records/synthetic/gpt-rows.json");
  const browser = await chromium.launch();
  /** rows: what is in the sheet. The page is opened from a home page, as in the app. */
  async function open(w, email, width, options = {}, large = false) {
    const context = await browser.newContext({ viewport: { width, height: 882 }, locale: "ko-KR", timezoneId: "Asia/Seoul", deviceScaleFactor: shots ? 2 : 1, ...options }), page = await context.newPage();
    page.setDefaultTimeout(8000);
    Object.assign(page, { problems: [], asked: [] });
    page.on("pageerror", e => page.problems.push(e.message));
    context.on("request", r => page.asked.push(r.url()));
    await context.exposeFunction("serve", (name, args) => { try { return { out: w.as(email)[name](...args) }; } catch (e) { return { error: e.message }; } });
    await context.addInitScript(big => {
      if (big) document.addEventListener("DOMContentLoaded", () => { document.documentElement.style.fontSize = "200%"; });
      const run = (good, bad) => new Proxy({}, { get: (_, name) => name === "withSuccessHandler" ? f => run(f, bad) : name === "withFailureHandler" ? f => run(good, f)
        : (...args) => { self.serve(name, args).then(r => (r.error ? bad(new Error(r.error)) : good(r.out))); } });
      self.google = { script: { run: run() } };
    }, large);
    await context.route(HOME, r => r.fulfill({ contentType: "text/html", body: `<a href="${APP}">home</a>` }));
    await context.route(APP, r => r.fulfill({ contentType: "text/html; charset=utf-8", body: w.as(email).doGet({ parameter: {} }).html }));
    await page.goto(HOME); await page.click("a");
    return page;
  }
  const filled = rows => { const w = world("work-records"); w.as(OWNER).setup(); w.tabs["기록"].push(...rows); return w; };
  const again = async p => { const before = await p.textContent("#state"); await p.evaluate(() => { document.getElementById("state").textContent = ""; document.getElementById("again").click(); }); await p.waitForFunction(() => document.getElementById("state").textContent); return before; };
  const made = [...demo.map(d => [d.id, d.day, R.REC_HOWS[d.how], d.at, d.body]), ...gpt];
  const view = (p, v) => p.click(`[data-view=${v}]`), matter = (p, title) => p.locator(".by-topic .list > li").filter({ has: p.locator(`summary strong:text-is('${title}')`) });
  const chip = (p, text) => p.locator(".picks button").filter({ hasText: new RegExp(`^${text} \\d+$`) });

  for (const [name, width, options, large] of [["phone", 344], ["fold", 690], ["pc", 1280], ["dark", 344, { colorScheme: "dark" }], ["large", 344, {}, true]]) {
    const w = filled(made), page = await open(w, OWNER, width, options, large);
    const fits = async what => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name} ${what}: wider than the screen`);
    const shot = what => (shots ? page.screenshot({ path: `${shots}/views-${name}-${what}.png`, fullPage: true }) : null);
    await page.waitForSelector(".records");
    // By day first. The words about the calls of that day, its states, and the list of days.
    assert.deepEqual(await page.locator("[data-view]").evaluateAll(b => b.map(x => [x.textContent, x.getAttribute("aria-pressed")])), [["날짜별", "true"], ["내용별", "false"]]);
    assert.match(await page.textContent(".records .day"), /12월 28일.*예정 2 · 완료 1.*통화 요약가상 전기업체가 견적을 보내기로 함/);
    assert.match(await page.textContent(".day li:has(strong:text-is('가상 전기업체 견적 확인'))"), /통화/);
    await page.click("#days > summary");
    await page.waitForSelector("#days[open]");
    assert.match(await page.textContent("#days"), /날짜 목록 7일.*12월 28일.*통화 있음.*12월 19일.*업무 없음/);
    await fits("by day"); await shot("day");
    await page.click("#days button:has(strong:has-text('12월 21일'))");
    assert.match(await page.textContent("#day"), /12월 21일/);
    for (const b of await page.locator(".turns button, .picks button, .day-row").all()) if (await b.isVisible()) assert.ok((await b.boundingBox()).height >= 44);

    // By subject: one matter for the visit told on two days, oldest first, with its source and what comes next.
    await view(page, "topic");
    assert.equal(await page.locator(".month").count(), 0);
    assert.equal(await page.isVisible(".records [placeholder^='12/21']"), false);
    const items = Number(await page.evaluate(() => document.querySelectorAll(".by-topic .list > li").length));
    assert.equal(await page.textContent("#subjects"), `안건 ${items}건`);
    assert.equal(await matter(page, "수리 업체 방문").count(), 1);
    await matter(page, "수리 업체 방문").locator("summary").click();
    await page.waitForSelector("[data-matter][open] .steps");
    assert.match(await matter(page, "수리 업체 방문").textContent(), /예정.*12월 21일 .*~ .*12월 22일 \(화\) · 기록 2건 · 다음: 일정 12월 30일.*다음 할 일일정 · 12월 30일 \(수\) 10:00.*날짜순 이력 2건.*12월 21일.*출처: 12\/21 오후.*12월 22일.*하루 미룸/s);
    await fits("by subject"); await shot("topic");
    // Topics and states come from the records alone.
    assert.deepEqual((await page.locator(".picks[aria-label=주제] button").allTextContents()).map(t => t.replace(/ \d+$/, "")), ["전체", "문서", "시설", "프로그램"]);
    assert.equal(await chip(page, "취소").count(), 0);
    await chip(page, "문서").click();
    assert.match(await page.textContent("#subjects"), /안건 2건/);
    assert.equal(await page.evaluate(() => document.activeElement.textContent), "문서 2", "the keyboard stays where it was");
    await chip(page, "완료").click();
    assert.match(await page.textContent("#subjects"), /안건 1건/);
    await page.locator(".picks[aria-label=주제] button").first().click(); await page.locator(".picks[aria-label=상태] button").first().click();
    await page.fill("[type=search]", "하루 미룸");
    assert.match(await page.textContent("#subjects"), /안건 1건/);
    // The same words by day, and back.
    await view(page, "day");
    assert.match(await page.textContent("#found"), /찾은 자료 1건/);
    await view(page, "topic");
    await page.fill("[type=search]", "없는 낱말");
    assert.match(await page.textContent(".by-topic"), /맞는 안건이 없습니다/);
    await page.fill("[type=search]", "");
    // What is left to do is the same number in both.
    await chip(page, "할 일 남음").click();
    const left = await page.locator(".by-topic .list > li").count();
    await view(page, "day"); await page.click(".records >> text=남은 할 일과 일정");
    assert.equal(await page.textContent("#found"), `남은 할 일과 일정 ${left}건`);
    await page.click(".records >> text=달력으로 돌아가기");

    // A new row in the sheet, from GPT and from a call, reaches both views without opening the page again. What is open stays open.
    await view(page, "topic"); await chip(page, "전체").first().click(); await page.locator(".picks[aria-label=상태] button").first().click();
    const add = (id, how, title, more) => w.tabs["기록"].push([id, "2026-12-30", how, "2026-12-30 18:00", JSON.stringify({ synthetic: true, result: "ok", summary: more.summary ?? "", scope: how === "통화 요약" ? { calls: "ok" } : { chats: "ok", web: "none", files: "ok", voice: "none" }, excluded: {}, items: [{ type: "next", title, topic: "시설", text: more.text, state: "done", sure: "yes", from: more.from, due: "2026-12-30" }] })]);
    add("view-new-1", "채팅에서 저장", "수리 업체 방문", { text: "가상 수리를 마침", from: "12/30 가상 사진 ‘세면대 수리 후’" });
    add("view-new-2", "통화 요약", "수리 업체 방문", { text: "가상 수리를 마침", from: "12/30 가상 통화", summary: "가상 업체가 수리를 마쳤다고 알림." });
    await again(page);
    await page.waitForFunction(() => /기록 3건/.test(document.querySelector("[data-matter][open]")?.textContent));
    assert.match(await matter(page, "수리 업체 방문").textContent(), /완료.*12월 30일 \(수\) · 기록 3건.*다음 할 일기록된 것이 없습니다.*통화.*사진.*이름만 있습니다. 원본은 여기서 열 수 없습니다/s);
    assert.equal(await page.locator(".by-topic .list > li").count(), items, "no second matter");
    await matter(page, "수리 업체 방문").locator("text=이 날 보기").last().click();
    const day = await page.textContent(".records .day");
    assert.match(day, /12월 30일.*통화 요약가상 업체가 수리를 마쳤다고 알림.*사진·첨부가 적힌 자료 1건/s);
    assert.equal(await page.locator(".records .day > .list > li").count(), 1, "chat and call are one item");
    await page.click(".day >> text=이 안건의 이력 3건");
    assert.match(await page.evaluate(() => document.activeElement.textContent), /수리 업체 방문/);
    // Corrected by day: by subject it is the corrected one. Only a correction was added to the sheet.
    await view(page, "day");
    await page.click("#days button:has(strong:has-text('12월 24일'))");
    await page.click(".day summary >> text=비품 재고 알림 시험"); await page.click(".day details[open] >> text=고치기");
    await page.fill("dialog input >> nth=1", "가상 재고"); await page.click("dialog [type=submit]");
    await page.waitForFunction(() => !document.querySelector("dialog").open);
    await view(page, "topic");
    assert.equal(await chip(page, "가상 재고").textContent(), "가상 재고 1");
    assert.equal(w.tabs["기록"].length, 1 + made.length + 3);
    // Back is home at once: changing the view leaves nothing behind. Nothing was asked from anywhere else.
    await page.goBack();
    assert.equal(page.url(), HOME);
    assert.deepEqual([...new Set(page.asked.filter(u => !u.startsWith("data:")))].sort(), [HOME, APP]);
    assert.deepEqual(page.problems, [], name);
    await page.context().close();
  }

  // A topic with "|" in its name is its own choice and holds only its own matter.
  const barred = (id, day, topic, title) => [id, day, "채팅에서 저장", `${day} 18:00`, JSON.stringify({ synthetic: true, result: "ok", summary: "", scope: { chats: "ok" }, excluded: {}, items: [{ type: "action", title, topic, text: "가상", state: "doing", sure: "yes", from: "합성", due: "" }] })];
  const bars = await open(filled([barred("bar-0001", "2026-12-21", "문서|분류", "추가"), barred("bar-0002", "2026-12-22", "문서", "분류|추가")]), OWNER, 344);
  await bars.waitForSelector(".records"); await view(bars, "topic");
  assert.deepEqual(await bars.locator(".picks[aria-label=주제] button").allTextContents(), ["전체 2", "문서 1", "문서|분류 1"]);
  for (const [topic, title] of [["문서", "분류|추가"], ["문서|분류", "추가"]]) {
    await bars.locator(".picks[aria-label=주제] button").filter({ hasText: `${topic} 1` }).click();
    assert.deepEqual(await bars.locator(".by-topic .list summary strong").allTextContents(), [title]);
  }
  assert.deepEqual(bars.problems, []);
  await bars.context().close();

  // Nothing collected: both views say so, and no example topic stands in.
  let page = await open(filled([]), OWNER, 344);
  await page.waitForSelector(".records");
  assert.match(await page.textContent(".day"), /수집 안 됨/);
  await view(page, "topic");
  assert.match(await page.textContent(".records"), /아직 모인 기록이 없습니다/);
  assert.doesNotMatch(await page.textContent(".records"), /시설|구매|행정|전산/);
  if (shots) await page.screenshot({ path: `${shots}/views-empty.png`, fullPage: true });
  await page.context().close();
  // Refused: a stranger sees neither view, and an owner who lost the sheet keeps nothing on the screen.
  const w = filled(made);
  page = await open(w, OTHER, 344);
  await page.waitForSelector("text=본인만 볼 수 있습니다");
  assert.equal(await page.locator(".records, [data-view]").count(), 0);
  await page.context().close();
  page = await open(w, OWNER, 344);
  await page.waitForSelector(".records"); await view(page, "topic");
  await page.context().setOffline(true); await page.evaluate(() => document.getElementById("again").click());
  await page.context().setOffline(false);
  w.shared.delete(OWNER); await again(page);
  await page.waitForSelector("text=접근할 수 없습니다");
  assert.equal(await page.locator(".records, [data-view]").count(), 0);
  assert.deepEqual(page.problems, []);
  await browser.close();
  console.log("record views browser checks passed");
})().catch(error => { console.error(error); process.exit(1); });
