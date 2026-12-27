// The rules of docs/life-solver. Run by tests/test_life_solver.py. Every case is made up.
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import * as m from "../docs/life-solver/model.js";

const T = "2026-12-27T01:00:00.000Z";
const make = (more = {}) => m.create({ title: "거실 장판 들뜸", details: "창가 장판이 들떴다", category: "home", ...more }, T);
const reply = (request, more = {}) => ({ life_solver: 1, kind: "answer", request, source: "GPT", summary: "접착이 떨어졌을 가능성", next: "바닥의 물기 확인",
  options: [{ name: "직접", cost: { min: 5000, max: 10000, currency: "KRW" }, time: "1시간", pros: ["싸다"], cons: ["다시 뜰 수 있다"] }],
  recommended: "직접", evidence: [{ title: "안내", url: "https://example.com/a" }], checklist: ["물기 확인"], ...more });

test("the words as spoken are kept only with consent", () => {
  assert.equal(make({ original: "장판이 떴어" }).original, null);
  assert.equal(make({ original: "장판이 떴어", keepOriginal: "on" }).original, null);
  assert.equal(make({ original: "장판이 떴어", keepOriginal: true }).original, "장판이 떴어");
  assert.throws(() => make({ title: "  " }), /제목/);
  assert.deepEqual([make({ due: "2026-02-30" }).due, make({ category: "constructor" }).category], [null, "etc"]);
});

test("what is sent leaves out photos, the words as spoken, the person in charge and numbers", () => {
  const p = make({ original: "비밀원문", keepOriginal: true, owner: "담당자이름", details: "010-1234-5678, a@b.co, 02-123-4567 비밀번호: abcd, 요금 55000원" });
  const { text, id } = m.ask(p, "얼마나 드나요?", T);
  for (const hidden of ["비밀원문", "담당자이름", "1234", "a@b.co", "123-4567", "abcd"]) assert.ok(!text.includes(hidden), hidden);
  for (const kept of [id, "거실 장판 들뜸", "얼마나 드나요?", "55000원"]) assert.ok(text.includes(kept), kept);
  assert.equal(JSON.parse(text.slice(text.indexOf("{"))).kind, "answer"); // the form shown to the AI is itself valid
  assert.equal(m.parse(m.INTAKE).kind, "new");
});

test("hiding numbers never changes the request's own number", () => {
  const p = make();
  for (let i = 0; i < 3000; i++) { // two in a thousand were lost when it had digits
    const { id, text } = m.ask(p, "", T);
    assert.ok(text.includes(`[LIFE SOLVER 요청 ${id}]`) && /^LS-[A-Z]{12}$/.test(id), id);
    p.requests.length = p.history.length = 0;
  }
});

test("an answer is put in once, and only into the problem that asked", () => {
  const p = make(), other = make(), r = m.ask(p, "질문", T);
  m.receive(p, m.parse(`네, 정리했습니다.\n\`\`\`json\n${JSON.stringify(reply(r.id))}\n\`\`\`\n더 필요하면 말씀하세요.`), T);
  assert.deepEqual([p.research.length, p.next, p.checklist[0].text, p.requests[0].state], [1, "바닥의 물기 확인", "물기 확인", "answered"]);
  const before = JSON.stringify([p, other]);
  assert.throws(() => m.receive(p, reply(r.id), T), /이미 반영/);
  assert.throws(() => m.receive(other, reply(r.id), T), /요청 번호/);
  assert.throws(() => m.receive(p, reply(undefined), T), /요청 번호/);
  assert.equal(JSON.stringify([p, other]), before);
  const next = m.ask(p, "전세인데 누가 내나요?", T);
  assert.ok(next.text.includes("이전 조사: 접착이") && next.text.includes("[남음] 물기 확인"));
  m.receive(p, reply(next.id), T);
  assert.deepEqual([p.research.length, p.checklist.length], [2, 1]); // the same task is not listed twice
  assert.deepEqual(p.turns.map(t => t.who), ["me", "ai", "me", "ai"]);
});

test("a broken answer changes nothing and can be asked for again", () => {
  const p = make(), r = m.ask(p, "", T), whole = JSON.stringify(reply(r.id));
  for (const [bad, why] of [["", /없습니다/], ["그냥 글입니다", /JSON 형식이 없/], [whole.slice(0, -40), /끊겼/], ['{"life_solver":', /끊겼/],
    [JSON.stringify({ a: 1 }), /형식의 답이 아닙/]]) assert.throws(() => m.parse(bad), why, bad);
  assert.throws(() => m.receive(p, reply(r.id, { summary: "" }), T), /summary/);
  assert.throws(() => m.receive(p, m.parse(m.INTAKE), T), /새 문제/);
  assert.equal(p.research.length, 0);
  r.reason = "끊김";
  assert.ok(m.again(r).includes(r.id));
  assert.equal(m.parse(whole.replaceAll('"', "“")).request, r.id); // curled quotes
  m.receivePlain(p, r, "글로만 온 답", T);
  assert.deepEqual([r.state, p.turns.at(-1).text, p.research.length], ["answered", "글로만 온 답", 0]);
});

test("nothing an AI writes can become a script or a made-up number", () => {
  const p = make(), r = m.ask(p, "", T);
  const got = m.receive(p, reply(r.id, { evidence: [{ title: "x", url: "javascript:alert(1)" }, { url: "data:text/html,x" }, null, { url: "https://ok.example/" }],
    options: [{ name: "a", cost: { min: "5000", currency: "KRW" } }, { name: "b", cost: { min: 9, max: 1, currency: "KRW" } }, { name: "c", cost: { min: 0, max: 0, currency: "KRW" } }, 7],
    recommended: "없는 방법", scripts: "x", questions: [1, "언제?"] }), T);
  assert.deepEqual(got.evidence.map(e => e.url), ["https://ok.example/"]);
  assert.deepEqual(got.options.map(o => o.cost && m.money(o.cost)), [null, null, "무료"]);
  assert.deepEqual([got.recommended, got.scripts, got.questions], [null, [], ["언제?"]]);
  assert.equal(m.money({ min: 5000, max: 10000, currency: "KRW" }), "₩5,000 ~ ₩10,000");
});

test("health, law and money always carry a warning", () => {
  assert.equal(m.caution(make()), null);
  assert.match(m.caution(make({ category: "health" })), /의사.*119/);
  assert.match(m.caution(make({ title: "보증금을 못 받음", category: "move" })), /변호사/);
  assert.match(m.caution(make({ details: "카드 연체 이자" })), /전문가/);
  const p = make(), r = m.ask(p, "", T);
  m.receive(p, reply(r.id, { expert: true }), T);
  assert.match(m.caution(p), /전문가/);
});

test("done, back again, found again", () => {
  const p = make(), others = [make({ title: "인터넷 끊김", category: "telecom" }), make({ title: "이사 준비", priority: "high" })];
  m.setStatus(p, "doing", T);
  assert.throws(() => m.complete(p, " ", T), /확인한 내용/);
  m.complete(p, "양면테이프로 붙이고 일주일 확인", T);
  assert.throws(() => m.setStatus(p, "doing", T), /다시 열기/);
  assert.throws(() => m.ask(p, "", T), /완료된/);
  const all = [p, ...others];
  assert.deepEqual(m.counts(all), { waiting: 2, doing: 0, done: 1 });
  assert.deepEqual(m.find(all, { text: "양면테이프", status: "done" }), [p]);
  assert.deepEqual(m.find(all, { status: "open" }).map(x => x.title), ["이사 준비", "인터넷 끊김"]);
  assert.deepEqual(m.find(all, { category: "telecom" }).length, 1);
  assert.deepEqual(m.similar(all, "장판이 또 들떴어요"), [p]);
  assert.deepEqual(m.similar(all, "세탁기 소음"), []);
  m.reopen(p, true, T);
  assert.deepEqual([p.status, p.recurrences.length, p.completions.length], ["doing", 1, 1]);
  assert.ok(m.ask(p, "", T).text.includes("이전 해결: 양면테이프"));
});

test("edits leave the earlier value", () => {
  const p = make();
  assert.equal(m.edit(p, { ...p, due: "2026-12-30", priority: "high" }, T), 2);
  assert.deepEqual(p.history.slice(1).map(h => h.what), ["우선순위 변경: 보통 → 급함", "기한 변경: 없음 → 2026-12-30"]);
  assert.equal(m.edit(p, {}, T), 0);
  assert.throws(() => m.edit(p, { title: "" }, T), /제목/);
});

test("due dates and the calendar file", () => {
  const p = make({ due: "2026-12-31", title: "긴 제목, 쉼표; 그리고 " + "가".repeat(60) });
  assert.deepEqual(["2026-12-28", "2026-12-30", "2026-12-31", "2027-01-02"].map(d => m.due(p, d).text), ["기한 3일 남음", "기한 1일 남음", "오늘이 기한", "기한 2일 지남"]);
  assert.deepEqual([m.reminders([p], "2026-12-28").length, m.reminders([p], "2027-01-02").length], [0, 1]);
  const file = m.calendar(p, new Date(T));
  assert.ok(file.split("\r\n").every(l => Buffer.byteLength(l) <= 75));
  const lines = file.replaceAll("\r\n ", "");
  assert.ok(lines.includes("DTSTART;VALUE=DATE:20261231\r\nDTEND;VALUE=DATE:20270101") && lines.includes("쉼표\\; ") && lines.includes("DTSTAMP:20261227T010000Z"));
});

test("unknown data is refused", () => {
  assert.throws(() => m.open({ schema: 2, problems: [] }), /형식/);
  assert.throws(() => m.open(null), /형식/);
  assert.doesNotThrow(() => m.open(m.blank()));
});

// Real replies to the app's own text about made-up problems, exactly as they came (#197).
const folder = new URL("life_solver_answers/", import.meta.url);
for (const name of fs.readdirSync(folder)) test(`a real reply is accepted: ${name}`, () => {
  const { problem, reply: pasted } = JSON.parse(fs.readFileSync(new URL(name, folder)));
  const got = m.receive(problem, m.parse(pasted), T);
  assert.ok(got.options.length > 1 && got.next);
});
