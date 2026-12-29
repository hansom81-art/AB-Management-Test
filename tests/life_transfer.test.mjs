// Bringing records into LIFE SOLVER (#325). Run by tests/test_life_solver.py. Every record is made up.
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import * as m from "../docs/life-solver/model.js";
import * as t from "../docs/life-solver/transfer.js";
import * as c from "../prototypes/life-consult/consult.js";

const T = "2026-12-27T01:00:00.000Z", L = "2026-12-28T01:00:00.000Z";
const copy = v => structuredClone(v), file = v => JSON.parse(JSON.stringify(v));
const make = (title = "거실 장판 들뜸") => {
  const p = m.create({ title, details: "가상 상황", category: "home", due: "2027-01-05" }, T), r = m.ask(p, "얼마인가요?", T);
  m.receive(p, { life_solver: 1, kind: "answer", request: r.id, summary: "가상 조사", evidence: [{ title: "안내", url: "https://example.com/a" }],
    options: [{ name: "직접", cost: { min: 0, max: 9, currency: "KRW" } }], checklist: ["물기 확인"] }, T);
  p.photos.push({ id: m.id(), at: T, kind: "problem" });
  return p;
};
const doc = (...problems) => ({ ...m.blank(), problems });
async function merge(mine, incoming) {
  const plan = await t.compare(mine, t.read(file(incoming))), out = copy(mine);
  t.apply(out, plan);
  return { out, n: t.count(plan), plan };
}
const note = JSON.parse(fs.readFileSync(new URL("life_note_export.json", import.meta.url)));

test("into an empty app everything arrives exactly, and a second time nothing does", async () => {
  const theirs = doc(make("가"), make("나"));
  const first = await merge(m.blank(), theirs);
  assert.deepEqual(first.out.problems, theirs.problems);
  const second = await merge(first.out, theirs);
  assert.deepEqual([second.n.same, second.out], [2, first.out]);
});

test("the side that went on wins, whichever it is", async () => {
  const p = make(), later = copy(p);
  m.setStatus(later, "doing", L);
  m.check(later, later.checklist[0].id, true, L);
  assert.deepEqual((await merge(doc(p), doc(later))).out.problems, [later]);
  const old = await merge(doc(later), doc(p));
  assert.deepEqual([old.n.older, old.out.problems], [1, [later]]);
  const looked = copy(p); // a source marked as checked is not in the history
  looked.research[0].evidence[0].checked = L;
  assert.equal((await merge(doc(looked), doc(p))).n.older, 1);
  assert.deepEqual((await merge(doc(p), doc(looked))).out.problems, [looked]);
});

test("changed on both sides: both are kept, once", async () => {
  const p = make(), here = copy(p), there = copy(p);
  m.complete(here, "여기서 해결", L);
  m.addCheck(there, "저기서 추가", L);
  const one = await merge(doc(here), doc(there));
  assert.deepEqual([one.n.copy, one.out.problems.length, one.out.problems[0]], [1, 2, here]);
  const { id, title, photos, ...rest } = one.out.problems[1];
  assert.deepEqual([title, photos.length], [`[사본] ${there.title}`, 1]);
  assert.notEqual(photos[0].id, there.photos[0].id); // erasing one record must not take the other's photo
  for (const key of Object.keys(rest)) assert.deepEqual(rest[key], there[key], key);
  assert.deepEqual((await merge(one.out, doc(there))).out, one.out);
  // An altered value that the history does not explain is not taken for the older one.
  const altered = { ...copy(p), details: "손으로 고친 파일" };
  assert.equal((await merge(doc(p), doc(altered))).n.copy, 1);
});

test("a record changed after the comparison stops everything", async () => {
  const p = make(), later = copy(p), mine = doc(p);
  m.setStatus(later, "doing", L);
  const plan = await t.compare(mine, doc(later));
  m.addCheck(mine.problems[0], "그 사이에 추가", L);
  assert.throws(() => t.apply(mine, plan), /다시 확인/);
});

test("해결노트: nothing is lost, and the same file adds nothing twice", async () => {
  const { out, n } = await merge(m.blank(), note);
  assert.equal(n.new, note.issues.length);
  assert.deepEqual(out.problems.map(p => p.imported.record), note.issues); // word for word
  const [floor, bill, done] = out.problems;
  assert.deepEqual([floor.status, floor.category, floor.priority, floor.due, floor.original], ["doing", "home", "high", "2027-01-05", note.issues[0].raw]);
  assert.deepEqual(floor.checklist.map(x => [x.text, x.done]), note.issues[0].plan.steps.map(x => [x.t, x.done]));
  assert.deepEqual([floor.next, floor.research[0].recommended, floor.research[0].options[0].costText], ["집주인에게 문자 보내기", "집주인에게 요청", "확인 필요"]);
  assert.deepEqual(floor.turns.map(x => x.who), ["me", "ai"]);
  assert.match(floor.turns[1].text, /https:\/\/example\.com\/guide/);
  assert.deepEqual([bill.status, bill.research, bill.checklist], ["waiting", [], []]);
  assert.deepEqual([done.status, done.completions[0].evidence, done.recurrences.length], ["done", "공유기를 바꿈", 1]);
  assert.deepEqual((await merge(out, note)).out, out);
  // Worked on here, then the same file again: what was done here stays, and no copy appears.
  m.check(floor, floor.checklist[1].id, true, L);
  const again = await merge(out, note);
  assert.deepEqual([again.n.same, again.out], [3, out]);
  // 해결노트 went on: the untouched record is updated, the one changed here is kept next to it.
  const newer = copy(note);
  newer.issues[0].log.push({ at: 1798400000000, kind: "event", text: "완료: 새 일" });
  assert.equal((await merge(out, newer)).n.copy, 1);
  // The imported record works like any other: it can be asked about, finished, and its original words are not sent.
  assert.ok(!m.ask(floor, "", L).text.includes(floor.original));
  m.complete(floor, "확인", L);
});

test("a damaged or hostile file is refused as a whole", async () => {
  const good = doc(make());
  const bad = change => { const d = file(good); change(d.problems[0], d); return () => t.read(d); };
  for (const change of [p => { delete p.history; }, p => { p.research[0].evidence[0].url = "javascript:alert(1)"; }, p => { p.category = "constructor"; }, p => { p.id = "../x"; },
    p => { p.research[0].options[0].cost = { min: "1" }; }, p => { p.photos[0].id = "a b"; }, p => { p.updated = "어제"; }, p => { p.checklist = {}; }, (p, d) => { d.problems.push(null); }]) assert.throws(bad(change), /손상/);
  assert.throws(bad((p, d) => d.problems.push(p)), /같은 번호/);
  assert.throws(() => t.read({ schema: 2, problems: [] }), /형식/);
  assert.throws(() => t.read(null), /형식/);
  assert.throws(() => t.read({ ...note, version: 2 }), /해결노트/);
  assert.throws(() => t.read({ ...note, issues: [...note.issues, { id: "x" }] }), /해결노트/);
});

// The candidate for asking directly

const said = "거실 장판이 떠요. 010-1234-5678로 연락 주세요. 저녁마다 인터넷이 끊겨요.";
const answers = new URL("life_consult_answers/", import.meta.url);
for (const name of fs.readdirSync(answers)) test(`a real reply to everything said at once: ${name}`, async () => {
  const made = c.sort(fs.readFileSync(new URL(name, answers), "utf8"), "Claude", T);
  assert.deepEqual(made.map(p => p.category), ["home", "telecom", "bill"]);
  assert.equal(made[1].due, "2027-01-05");
  assert.ok(made.every(p => p.next && p.checklist.length && p.research[0].source === "Claude"));
  assert.equal(c.now(made).text, made[1].next); // urgent and due first
  assert.deepEqual((await merge(m.blank(), doc(...made))).out.problems, made);
});

test("asking directly: hidden numbers, unusable replies, a further question", async () => {
  assert.ok(!c.prompt(said).includes("1234"));
  assert.throws(() => c.prompt(" "), /적으세요/);
  for (const reply of ["", "{", '{"items":[]}', '{"items":[{"title":"가"}]}', '{"items":[null]}', JSON.stringify({ items: Array(9).fill({}) })]) assert.throws(() => c.sort(reply, "모의 응답"));
  const p = make(), before = copy(p);
  const reply = text => JSON.stringify({ life_solver: 1, kind: "answer", source: "속인 이름", request: /LS-[A-Z]+/.exec(text)[0], summary: "두 번째" });
  const next = await c.further(p, "더 싸게?", reply, "모의 응답");
  assert.deepEqual([next.research.at(-1).summary, next.research.at(-1).source, p], ["두 번째", "모의 응답", before]);
  await assert.rejects(c.further(p, "더?", () => "끊긴 {", "모의 응답"));
  assert.deepEqual(p, before);
  assert.match(c.why({ code: "rate_limited" }), /한도/);
});
