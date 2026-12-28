// The ledger as the owner's Apps Script serves it (#269), in a real Chromium. Made-up requests only.
const assert = require("node:assert"), path = require("node:path"), { chromium } = require("playwright"), { world } = require("./request_alert_world.cjs"), { month, ask } = require("./live_ledger_book.cjs");
const APP = "https://script.google.com/macros/s/TEST_id-1/exec", SHOTS = process.env.SHOTS;
(async () => {
  const w = world("2026-12-28T01:00:00Z"), browser = await chromium.launch(), problems = []; // Monday 10:00 in Korea
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "ko-KR", timezoneId: "Asia/Seoul", deviceScaleFactor: SHOTS ? 2 : 1 });
  w.tabs[0].title = "26년 12월";
  w.values = month(ask(1, "2026-12-01", "전구 교체"), ask(2, "2026-12-02", "프린터 고장", { done: "완료" }));
  w.run("doGet", {});
  w.run("register", w.device());
  w.run("start", w.run("inspect", "https://docs.google.com/spreadsheets/d/1234567890abcdefghijklmn/edit#gid=7"));
  w.pass(1);
  let calls = 0;
  await context.exposeFunction("server", (name, args) => { calls++; try { return { ok: w.run(name, ...args) }; } catch (e) { return { no: e.message }; } });
  const open = async query => {
    const page = await context.newPage();
    page.on("pageerror", e => problems.push(e.message));
    await page.clock.install({ time: new Date(w.now) });
    await page.addInitScript(() => {
      const runner = (ok, no) => new Proxy({}, { get: (_, name) => name === "withSuccessHandler" ? f => runner(f, no) : name === "withFailureHandler" ? f => runner(ok, f)
        : (...args) => { window.server(name, args).then(r => ("no" in r ? no(new Error(r.no)) : ok(r.ok))); } });
      window.google = { script: { run: runner() } };
    });
    await page.route("**/*", route => { const url = route.request().url(); return url.startsWith(APP) ? route.fulfill({ contentType: "text/html; charset=utf-8", body: w.code_("doGet")({ parameter: Object.fromEntries(new URL(url).searchParams) }).html }) : route.abort(); });
    await page.goto(APP + query);
    return page;
  };
  const listed = page => page.$$eval("#list tbody tr", all => all.map(r => r.cells[4].innerText.trim()));
  const pass = async (page, minutes) => { for (let i = 0; i < minutes; i++) { w.pass(1); await page.clock.runFor(60000); await new Promise(r => setTimeout(r, 120)); } };

  let page = await open("");
  await page.getByRole("link", { name: "업무 대장" }).click();
  await page.waitForURL(`${APP}?v=ledger`);
  await page.getByText("서버 자동 확인 마지막 성공").waitFor({ timeout: 5000 }).catch(async e => { throw new Error((await page.innerText("body")).slice(0, 500) + problems.join() + e.message); });
  assert.deepEqual(await listed(page), ["전구 교체", "프린터 고장"]);
  assert.equal(await page.locator("#requests").getAttribute("href"), APP);
  assert.match(await page.locator("#sheet").getAttribute("href"), /^https:\/\/docs\.google\.com\/spreadsheets\/d\/1234567890abcdefghijklmn\/edit$/);
  assert.match(await page.locator("#say").innerText(), /18시 전체 점검 .*2건 일치/);
  assert.equal(await page.locator("#say").getAttribute("class"), "");
  // Open: a colleague's change appears by itself, and an unchanged sheet is not drawn again.
  w.values.push(ask(3, "2026-12-28", "정수기 고장"));
  await pass(page, 2);
  await page.getByText("새 요청 1건").first().waitFor();
  assert.ok((await listed(page))[0].startsWith("정수기 고장"));
  await page.evaluate(() => { document.querySelector("#list table").dataset.same = "1"; });
  await pass(page, 2);
  assert.equal(await page.locator("#list table[data-same]").count(), 1);
  await page.close();

  // Closed, with nothing running but the script: it finds the change and says when.
  calls = 0;
  w.values[4][8] = "완료";
  w.now = Date.parse("2026-12-28T08:54:00Z");
  w.pass(1);
  w.values.push(ask(4, "2026-12-28", "닫은 동안 적은 요청"));
  w.pass(10);
  assert.equal(calls, 0);
  page = await open("?v=ledger");
  await page.getByText("닫은 동안 적은 요청").waitFor();
  const said = await page.locator("#say").innerText();
  assert.match(said, /마지막으로 찾은 변경 12\. ?28\.?.* 18:00:00: 새 요청 1건 \(적은 뒤 길어도 5분 안에 찾음\)/);
  assert.match(said, /18시 전체 점검 .*18:00:00: 4건 일치/);
  for (const width of [344, 430, 690, 960, 1280]) for (const size of ["100%", "200%"]) {
    await page.setViewportSize({ width, height: 844 });
    await page.evaluate(s => { document.documentElement.style.fontSize = s; document.body.style.fontSize = s === "100%" ? "" : "32px"; }, size);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${width} ${size}`);
  }
  await page.evaluate(() => { document.documentElement.style.fontSize = document.body.style.fontSize = ""; });
  if (SHOTS) { await page.setViewportSize({ width: 1280, height: 900 }); await page.screenshot({ path: path.join(SHOTS, "hosted-ledger.png") }); await page.setViewportSize({ width: 390, height: 844 }); await page.screenshot({ path: path.join(SHOTS, "hosted-phone.png") }); }
  // The checks stop: the page does not pass for current.
  w.run("stop");
  await page.getByRole("button", { name: "지금 확인" }).click();
  await page.getByText("서버 자동 확인이 꺼져 있습니다").waitFor();
  // A passing fault keeps the words, a lost right removes them.
  w.broken = "Internal error";
  await page.getByRole("button", { name: "지금 확인" }).click();
  await page.getByText(/Internal error.*읽은 내용입니다.*자동으로 다시/).waitFor();
  assert.equal((await listed(page)).length, 4);
  w.broken = "The caller does not have permission";
  await page.getByRole("button", { name: "지금 확인" }).click();
  await page.getByText(/시트를 읽지 못했습니다.*권한/).waitFor();
  assert.ok(await page.locator("#body2").isHidden());
  assert.doesNotMatch(await page.evaluate(() => document.querySelector("header").innerHTML + document.querySelector("main").innerHTML), /정수기|직원 A/);
  w.broken = null;
  await page.getByRole("button", { name: "지금 확인" }).click();
  await page.getByText("닫은 동안 적은 요청").waitFor();
  assert.deepEqual(problems, []);
  await browser.close();
  console.log("ok");
})().catch(error => { console.error(error); process.exit(1); });
