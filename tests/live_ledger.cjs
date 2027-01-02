// Made-up requests only. Run by tests/test_live_ledger.py.
const assert = require("node:assert"), test = require("node:test"), core = require("../prototypes/live-ledger/core.js"), { workbook, month, ask, HEAD } = require("./live_ledger_book.cjs");
const read = async tabs => core.collect(await core.readBook(new Uint8Array(workbook(tabs))));
const base = () => [ask(1, "2026-12-01", "전구 교체"), ask(2, "2026-12-02", "프린터 용지 <걸림> & 소음", { dept: "부서 나", who: "직원 B", done: "   완료" })];

test("reads the months, whatever row the header is on, and nothing else", async () => {
  const d = await read([["26년 12월", month(...base())], ["26년 11월 ", [[...HEAD], ask(1, "2026-11-03", "의자 수리")]], ["2026년9월", [ask(1, "2026-09-01", "제목 줄 위의 요청"), ["", "", "안내", "", "", "", "", "날짜 없는 줄"], [...HEAD], ask(2, "2026-09-02", "아래 요청")]], ["다른 대장", null], ["26년 12월 사본", null]]);
  assert.deepEqual(d.rows.map(r => [r.month, r.date, r.title, r.status]), [[324, "2026-12-01", "전구 교체", "신청중"], [324, "2026-12-02", "프린터 용지 <걸림> & 소음", "완료"], [323, "2026-11-03", "의자 수리", "신청중"], [321, "2026-09-01", "제목 줄 위의 요청", "신청중"], [321, "2026-09-02", "아래 요청", "신청중"]]);
  assert.deepEqual([d.months.map(core.monthName), d.odd], [["26년 12월", "26년 11월", "26년 9월"], []]);
});
test("a request without words is still being written; a tab with other columns is named", async () => {
  const d = await read([["26년 12월", month(...base(), ask(3, "2026-12-03", "  "))], ["26년 11월", [["이름", "값"], ["a", "b"]]]]);
  assert.deepEqual([d.rows.length, d.odd], [2, ["26년 11월"]]);
});
test("a request carried over to the next month is one request, and two equal ones in a month are two", async () => {
  const old = ask(9, "2026-11-30", "문 고장"), d = await read([["26년 12월", month(...base(), [...old.slice(0, 8), "완료", "교체함"], ask(5, "2026-12-05", "누수"), ask(6, "2026-12-05", "누수"))], ["26년 11월", month(old)]]);
  assert.equal(d.rows.length, 5);
  assert.deepEqual(d.rows.filter(r => r.title === "문 고장").map(r => [r.month, r.status, r.note]), [[323, "완료", "교체함"]]);
  assert.equal(new Set(d.rows.map(r => r.id)).size, 5);
});
test("new, edited, finished, noted, sorted and removed requests are told apart, across a new month too", async () => {
  const before = (await read([["26년 12월", month(...base(), ask(3, "2026-12-03", "지울 요청", { who: "직원 C" }), ask(4, "2026-12-04", "고칠 요청", { who: "직원 D" }))]])).rows, kept = core.snapshot(before);
  assert.doesNotMatch(JSON.stringify(kept), /전구|직원|부서|신청중/);
  assert.deepEqual(core.changes(kept, [...before].reverse()), { added: [], edited: [], marked: [], removed: 0 });
  const [a, b] = base(), after = (await read([["27년 1월", month(ask(1, "2027-01-02", "새해 요청"))], ["26년 12월", month([...b.slice(0, 9), "부품 교체"], [...a.slice(0, 8), "완료", ""], ask(4, "2026-12-04", "고친 요청", { who: "직원 D" }))]])).rows;
  const c = core.changes(kept, after), title = id => after.find(r => r.id === id).title;
  assert.deepEqual([c.added.map(title), c.edited.map(title), c.marked.map(title), c.removed], [["새해 요청"], ["프린터 용지 <걸림> & 소음", "고친 요청"], ["전구 교체"], 1]);
  assert.deepEqual(core.changes(null, after), { added: [], edited: [], marked: [], removed: 0 });
});
test("the state is what the sheet says; unknown words are left to a person", () => {
  for (const [status, id] of [["신청중", "wait"], ["진행중", "doing"], ["보류", "hold"], ["완료", "done"], ["반려", "back"], ["미기재", "ask"], ["처리완료?", "ask"]]) assert.equal(core.stateOf({ status }), id, status);
  assert.deepEqual(["완료", "반려", "보류", "아무 말"].map(status => core.isOpen({ status })), [false, false, true, true]);
});
test("days since a request count Korean days", () => {
  const at = t => core.waited({ date: "2026-12-20" }, Date.parse(t));
  assert.deepEqual([at("2026-12-19T15:00:00Z"), at("2026-12-20T14:59:00Z"), at("2026-12-20T15:00:00Z"), at("2026-12-28T01:00:00Z")], [0, 0, 1, 8]);
  assert.equal(core.waited({ date: "12월 중" }, 0), null);
});
test("each request keeps its own row in the sheet, also when empty rows are left out of the file", async () => {
  const book = await core.readBook(new Uint8Array(workbook([["26년 12월", month(...base())]], { sparse: true })));
  assert.deepEqual(core.collect(book).rows.map(r => [r.tab, r.row]), [["26년 12월", 5], ["26년 12월", 6]]);
});
test("a person in charge is shown only when the sheet has that column", async () => {
  const [head, ...rows] = [HEAD, ...base()].map((r, i) => [...r, i ? "직원 Z" : "처리담당자"]);
  assert.deepEqual((await read([["26년 12월", [head, ...rows]]])).rows.map(r => r.by), ["직원 Z", "직원 Z"]);
  assert.deepEqual((await read([["26년 12월", month(...base())]])).rows.map(r => r.by), ["", ""]);
});
test("goods come from fixed words", () => {
  for (const [title, goods] of [["3층 전구가 나갔습니다", "조명"], ["사물함이 안 열려요", "락커"], ["모니터가 꺼집니다", "PC·모니터"], ["세면대 누수", "누수·배관"], ["알 수 없는 말", "기타 (수리)"]]) assert.equal(core.goodsOf({ title, kind: "수리" }), goods, title);
});
test("the file is found wherever the connector's answer holds it; a cut or foreign file is refused", async () => {
  const text = workbook([["26년 12월", month(...base())]]).toString("base64");
  for (const answer of [{ payload: { id: "x", content: text } }, { content: [{ type: "text", text: JSON.stringify({ content: text }) }] }, { content: [{ type: "text", text: "{}" }, { type: "resource", resource: { blob: text } }] }]) assert.equal((await core.readBook(core.bytesOf(answer))).length, 1);
  assert.throws(() => core.bytesOf({ payload: { content: "(file sent separately)" } }), /시트 파일이 없습니다/);
  await assert.rejects(core.readBook(core.bytesOf({ a: text.slice(0, 400) })), /중간에 끊겼습니다/);
  for (const answer of [{ payload: { modifiedTime: "2026-12-28T03:05:07.843Z" } }, { content: [{ type: "text", text: '{"modifiedTime":"2026-12-28T03:05:07.843Z"}' }] }]) assert.equal(core.modifiedOf(answer), "2026-12-28T03:05:07.843Z");
  assert.equal(core.modifiedOf({ payload: {} }), "");
});
test("looks every minute at work and every five otherwise", () => {
  assert.deepEqual(["2026-12-28T00:00:00Z", "2026-12-28T08:29:00Z", "2026-12-28T08:30:00Z", "2026-12-27T01:00:00Z"].map(t => core.pause(Date.parse(t))), [1, 1, 5, 5]);
});

test("the board: open requests, the same ones before, and what solved them (#402)", () => {
  const { board, topicOf, pastOf, tipsOf } = require("../prototypes/live-ledger/board.js");
  const tabs = [{ name: "27월 1월", month: core.monthOf("27월 1월"), rows: month(ask(1, "2027-12-31", "프린터 고장"), ask(2, "2027-01-02", "락커 잠김"), ask(3, "2027-01-02", "락커 잠김"), ask(4, "2026-12-05", "전구 교체", { note: "12월 이월 (기존 No.4) · 내일 방문" })) },
    { name: "26년 12월", month: core.monthOf("26년 12월"), rows: month(ask(1, "2026-12-01", "락커 안 열림", { done: "완료", note: "업체 031-000-0000" }), ask(4, "2026-12-05", "전구 교체", { done: "완료" })) },
    { name: "26년 11월", month: core.monthOf("26년 11월"), rows: month(ask(1, "2026-11-01", "의자 수리")) }];
  const d = board(tabs, "2027-01-02");
  assert.equal(tabs[0].month, core.monthOf("27년 1월"));
  assert.deepEqual(d.open.map(r => [r.date, r.title]), [["2027-01-02", "락커 잠김"], ["2027-01-02", "락커 잠김"], ["2026-12-31", "프린터 고장"]]); // two alike on one day are two
  assert.deepEqual([d.stale, d.all.length], [1, 6]);
  assert.deepEqual(tipsOf(pastOf(d.open[0], d.all)), [["연락처", "업체 031-000-0000", "2026-12-01"]]);
  const two = board([{ name: "a", month: 2, rows: month(ask(1, "2026-12-31", "프린터", { who: "직원 A" })) }, { name: "b", month: 1, rows: month(ask(1, "2026-12-31", "프린터", { who: "직원 B", done: "완료" })) }], "2027-01-02");
  assert.deepEqual(two.open.map(r => r.who), ["직원 A"]); // another person's finished request does not hide it
  const twice = board([["27년 1월", "2027-01-02", "전구"], ["27월 1월", "2027-01-01", "의자"], ["26년 12월", "2026-12-20", "누수"]].map(([name, date, title]) => ({ name, month: core.monthOf(name), rows: month(ask(1, date, title)) })), "2027-01-02");
  assert.deepEqual([twice.open.length, twice.stale], [3, 0]); // two tabs of one month are one month
  assert.deepEqual(["증정품 전달", "정품 인증 요청", "락커 번호판 교체"].map(topicOf), ["", "윈도우 인증", ""]);
});
