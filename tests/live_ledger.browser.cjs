// The page in a real Chromium, with a stand-in for claude.ai's connector call. Made-up requests only.
const assert = require("node:assert"), fs = require("node:fs"), path = require("node:path"), { chromium } = require("playwright"), { workbook, month, ask } = require("./live_ledger_book.cjs");
const SHOTS = process.env.SHOTS, HOME = "https://page.example/";
(async () => {
  const html = fs.readFileSync(process.argv[2], "utf8"), browser = await chromium.launch(), problems = [];
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "ko-KR", timezoneId: "Asia/Seoul", deviceScaleFactor: SHOTS ? 2 : 1 });
  const rows = [ask(1, "2026-12-01", "전구 교체"), ask(2, "2026-12-02", "프린터 고장 <b>굵게</b>", { dept: "부서 나", who: "직원 B", done: "완료", note: "부품 교체" }), ask(3, "2026-12-03", "의자 수리", { dept: "부서 다", who: "직원 C" })];
  const sheet = { tabs: [["26년 12월", month(...rows)], ["26년 11월", month(ask(1, "2026-11-03", "누수", { done: "완료" }))], ["다른 대장", null]], at: "2026-12-28T00:59:00Z", no: null, calls: [] };
  await context.exposeFunction("connector", (server, tool, input, options) => {
    sheet.calls.push(tool);
    assert.deepEqual([server, input.fileId, options.cache], ["Google Drive", "1234567890abcdefghijklmn", false]);
    if (sheet.no) return { no: sheet.no };
    if (tool === "get_file_metadata") return { ok: { payload: { modifiedTime: sheet.at } } };
    assert.equal(tool, "download_file_content");
    return { ok: { payload: { content: workbook(sheet.tabs).toString("base64") } } };
  });
  await context.route("**/*", route => (route.request().url() === HOME ? route.fulfill({ contentType: "text/html; charset=utf-8", body: html }) : route.abort()));
  const open = async (absent = false) => {
    const page = await context.newPage();
    page.on("pageerror", e => problems.push(e.message));
    await page.clock.install({ time: new Date("2026-12-28T01:00:00Z") }); // Monday 10:00 in Korea
    await page.addInitScript(absent => { window.claude = { use: async name => (absent || name !== "mcp" ? null : { callTool: async (...a) => { const r = await window.connector(...a); if (r.no) throw r.no; return r.ok; } }) }; }, absent);
    await page.goto(HOME);
    return page;
  };
  const listed = page => page.$$eval("#list tbody tr", all => all.map(r => r.cells[4].innerText.trim()));
  const kpi = page => page.$$eval("#kpi b", all => all.map(x => Number(x.textContent)));
  const until = async (page, check, what) => { for (let i = 0; i < 60; i++) { if (await check()) return; await new Promise(r => setTimeout(r, 50)); } throw new Error(`${what}: ${await page.innerText("body")}`); };
  const pass = async (page, minutes) => { for (let i = 0; i < minutes; i++) { await page.clock.runFor(60000); await new Promise(r => setTimeout(r, 120)); } };

  let page = await open();
  await page.getByText("마지막 확인").waitFor();
  assert.deepEqual(await kpi(page), [3, 2, 2, 1, 0]);
  assert.deepEqual(await listed(page), ["의자 수리", "전구 교체", "프린터 고장 <b>굵게</b>"]); // open ones first, and words are never markup
  assert.ok(await page.locator("#news").isHidden(), "the first visit has nothing to compare with");
  // Nothing changed: only the change time is asked.
  sheet.calls.length = 0;
  await pass(page, 2);
  assert.deepEqual([...new Set(sheet.calls)], ["get_file_metadata"]);
  assert.ok(sheet.calls.length >= 2);
  // A colleague writes, finishes and deletes. The open page follows by itself, without a new version of it.
  rows[0][8] = "완료"; rows.splice(2, 1); rows.push(ask(4, "2026-12-28", "정수기 고장", { who: "직원 D" }));
  sheet.tabs[0][1] = month(...rows); sheet.at = "2026-12-28T01:03:00Z";
  await pass(page, 2);
  await page.getByText("새 요청 1건 · 처리 상태 바뀜 1건 · 삭제 1건").waitFor();
  assert.deepEqual(await kpi(page), [3, 1, 0, 2, 0]);
  await page.getByText("방금 본 변경은 시트를 고친 뒤").waitFor(); // the measured delay
  assert.match((await listed(page))[0], /^정수기 고장\s+새 요청$/);
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "ledger.png"), fullPage: true });
  await page.close(); // the computer is off: nothing of this runs anywhere

  // A new month appears meanwhile. Opened later, also on another day, the page shows the present sheet and what is new since.
  sheet.tabs.unshift(["27년 1월", month(ask(1, "2027-01-04", "새해 요청"))]); sheet.at = "2027-01-04T00:00:00Z";
  page = await open();
  await page.getByText("새 요청 2건").waitFor();
  assert.equal(await page.locator("#month").inputValue(), "325");
  assert.deepEqual(await kpi(page), [1, 1, 0, 0, 0]);
  await page.getByRole("button", { name: "바뀐 것만 보기" }).click();
  assert.equal((await listed(page)).length, 3); // two new ones and the one that was finished
  await page.getByRole("button", { name: "확인함" }).click();
  assert.equal(await page.locator("#kpi [aria-pressed=true]").getAttribute("data-status"), ""); // nothing is new any more: all are shown
  await page.locator("#month").selectOption("325");
  assert.ok(await page.locator("#news").isHidden());
  assert.doesNotMatch(await page.evaluate(() => JSON.stringify({ ...localStorage })), /정수기|직원|굵게/, "no words of a request stay in the browser");
  // The other views.
  await page.locator("#month").selectOption("324");
  await page.locator("[data-pick='부서 나']").click();
  assert.equal((await listed(page)).length, 1);
  await page.getByRole("tab", { name: "품목별" }).click();
  await page.locator("[data-pick='조명']").waitFor();
  await page.getByRole("tab", { name: "찾기" }).click();
  await page.locator("#q").fill("부품");
  assert.equal((await listed(page)).length, 1);
  await page.locator("#where").selectOption("부서 가");
  assert.equal((await listed(page)).length, 0);
  await page.locator("#q").fill("");
  const ofDept = (await listed(page)).length;
  assert.ok(ofDept >= 3, "a department alone lists all of its requests");
  // The details name the place in the sheet, invent nothing, and stay open while the page reads again.
  await page.locator("#list summary").first().click();
  const told = await page.locator("#list details[open] dl").innerText();
  for (const part of ["접수일", "신청자", "처리 상태", "담당\n원본에 적혀 있지 않음", "원본 위치\n‘27년 1월’ 탭 5행"]) assert.ok(told.includes(part), `${part}: ${told}`);
  await page.getByRole("button", { name: "지금 확인" }).click();
  await page.waitForFunction(() => !document.getElementById("now").disabled);
  assert.equal(await page.locator("#list details[open]").count(), 1);
  // A state that somebody starts to write gets its own number, and one that is not known is left to a person.
  const plain = sheet.tabs[0][1];
  sheet.tabs[0][1] = month(ask(1, "2027-01-04", "새해 요청"), ask(2, "2027-01-04", "부품 기다림", { done: "보류" }), ask(3, "2027-01-04", "모를 말", { done: "글쎄" }));
  await page.getByRole("button", { name: "지금 확인" }).click();
  await page.getByRole("tab", { name: "월·부서별" }).click();
  await page.locator("#month").selectOption("325");
  await page.locator("#kpi [data-status=ask]").click();
  assert.match((await listed(page)).join(), /^모를 말/);
  assert.equal(await page.locator("#kpi [data-status=hold] b").innerText(), "1");
  await page.locator("#kpi [data-status='']").click();
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "ledger-states.png"), fullPage: true });
  sheet.tabs[0][1] = plain;
  await page.getByRole("button", { name: "지금 확인" }).click();
  await page.waitForFunction(() => !document.querySelector("#kpi [data-status=ask]"));
  // The addresses of this page and its sheet go to AB WORKSPACE after the #, where no server sees them.
  const add = new URL(await page.locator("#add").getAttribute("href"));
  assert.deepEqual([add.origin + add.pathname + add.search, decodeURIComponent(add.hash)], ["https://hansom81-art.github.io/AB-Management-Test/workspace/", "#add=https://claude.ai/artifact/SYNTHETIC\nhttps://docs.google.com/spreadsheets/d/" + "1234567890abcdefghijklmn/edit"]);
  await page.getByRole("tab", { name: "월·부서별" }).click();
  await page.locator("#month").selectOption("0");
  await page.locator("#kpi [data-status=open]").click();
  assert.equal((await listed(page)).length, 2);
  for (const width of [344, 430, 690, 960, 1280]) for (const size of ["100%", "200%"]) {
    await page.setViewportSize({ width, height: 844 });
    await page.evaluate(s => { document.documentElement.style.fontSize = s; document.body.style.fontSize = s === "100%" ? "" : "32px"; }, size);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${width} ${size}`);
  }
  await page.evaluate(() => { document.documentElement.style.fontSize = document.body.style.fontSize = ""; });
  await page.setViewportSize({ width: 390, height: 844 });
  assert.deepEqual(await page.$$eval("button, a.link, input, select", all => all.filter(x => x.offsetParent && x.getBoundingClientRect().height < 43.5).map(x => x.outerHTML.slice(0, 80))), []);
  if (SHOTS) { await page.screenshot({ path: path.join(SHOTS, "ledger-phone.png") }); await page.emulateMedia({ colorScheme: "dark" }); await page.screenshot({ path: path.join(SHOTS, "ledger-dark.png") }); }
  // A passing fault keeps what was read, says so, and mends itself.
  sheet.no = { code: "server_unavailable", message: "잠시 응답 없음", retryable: true };
  await pass(page, 2);
  await page.getByText(/잠시 응답 없음.*아래는 .*에 읽은 내용입니다.*자동으로 다시 시도/).waitFor();
  assert.equal((await listed(page)).length, 2);
  sheet.no = null;
  await pass(page, 2);
  await page.getByText("마지막 확인").waitFor();
  // The right to see the sheet is taken away: the words leave the screen, and nothing is asked again until the viewer acts.
  sheet.no = { code: "tool_error", message: "File not found" };
  await pass(page, 2);
  await page.getByText("이 계정에 시트를 볼 권한이 있는지").waitFor();
  assert.ok(await page.locator("#body2").isHidden());
  assert.doesNotMatch(await page.evaluate(() => document.querySelector("header").innerHTML + document.querySelector("main").innerHTML), /정수기|직원 [A-D]|부서 [가-다]/);
  sheet.calls.length = 0;
  await pass(page, 6);
  assert.equal(sheet.calls.length, 0);
  sheet.no = null;
  await page.getByRole("button", { name: "지금 확인" }).click();
  await page.getByText("마지막 확인").waitFor();
  sheet.tabs = [["요청", month(ask(1, "2026-12-01", "전구 교체"))]];
  await page.getByRole("button", { name: "지금 확인" }).click();
  await page.getByText(/이름이 ‘26년 12월’ 같은 탭이 없습니다.*읽은 내용/).waitFor();
  await page.close();
  page = await open(true); // not signed in, or outside claude.ai
  await page.getByText("본인 계정으로 로그인한 뒤").waitFor();
  assert.ok(await page.locator("#body2").isHidden());
  assert.deepEqual(problems, []);
  await browser.close();
  console.log("ok");
})().catch(error => { console.error(error); process.exit(1); });
