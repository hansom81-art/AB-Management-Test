import assert from "node:assert/strict";
import test from "node:test";
import * as m from "../prototypes/call-log/web/model.js";
import { Session } from "../prototypes/call-log/web/session.js";

const call = (ref, extra = {}) => ({ ref, kind: "business", at: "2026-12-24T10:05:00+09:00", company: "가온", contact: "담당 가",
  summary: "요약", decisions: [], requests: [], followups: [], withheld: 0, outdated: false, ...extra });
const view = (calls, extra = {}) => ({ schema: "call-view/1", synthetic: true, data_at: "2026-12-25T12:00:00+09:00",
  failed_batches: 0, problems: [], held: [], calls, ...extra });
const due = (status, date, said = null) => ({ status, date, said });

test("refuses unknown and real data", () => {
  assert.throws(() => m.read({ schema: "x" }), /형식/);
  assert.throws(() => m.read(view([], { synthetic: false })), /합성/);
});

test("open items leave out finished and moved ones", () => {
  const data = m.read(view([call("a", {
    followups: [{ text: "1", state: "open", due: null }, { text: "2", state: "done", due: null }],
    requests: [{ text: "3", state: "moved", by: "us", due: null }, { text: "4", state: "open", by: "them", due: null }] })]));
  assert.deepEqual(data.open.map(t => [t.text, t.type]), [["1", "후속 조치"], ["4", "요청받음"]]);
});

test("due dates: confirmed and expected are kept apart", () => {
  const day = "2026-12-25";
  assert.equal(m.dueNote(due("confirmed", "2026-12-24"), day), "기한 지남");
  assert.equal(m.dueNote(due("tentative", "2026-12-24"), day), "예상일 지남");
  assert.equal(m.dueNote(due("confirmed", day), day), "오늘");
  assert.equal(m.dueNote(due("tentative", null, "연휴 뒤"), day), "");
  assert.equal(m.dueNote(null, day), "");
  const groups = m.openGroups([null, due("tentative", null, "곧"), due("confirmed", "2026-12-30"),
    due("tentative", "2026-12-28"), due("confirmed", "2026-12-26")].map((d, i) => ({ text: i, due: d })));
  assert.deepEqual(groups.map(g => [g.name, g.tasks.map(t => t.text)]),
    [["확정 기한", [4, 2]], ["미확정 기한", [3, 1]], ["기한 없음", [0]]]);
});

test("today follows Korea, not the device", () => {
  assert.equal(m.today(Date.parse("2026-12-24T15:00:00Z")), "2026-12-25");
});

test("search by words, company and contact", () => {
  const calls = m.read(view([
    call("syn-1", { followups: [{ text: "견적서 보내기", state: "done", owner: "나", due: due("tentative", null, "연휴 뒤") }] }),
    call("syn-2", { company: "다온" }), call("syn-3", { company: null, contact: null, summary: null })])).calls;
  const refs = q => m.search(calls, q).map(c => c.ref);
  assert.deepEqual(refs({}), ["syn-1", "syn-2", "syn-3"]);
  assert.deepEqual(refs({ words: " 가온  견적서 " }), ["syn-1"]);
  assert.deepEqual(refs({ words: "연휴" }), ["syn-1"]);
  assert.deepEqual(refs({ words: "SYN-3" }), ["syn-3"]);
  assert.deepEqual(refs({ company: "다온" }), ["syn-2"]);
  const people = m.contacts(calls);
  assert.deepEqual(people.map(p => p.label), ["담당 가 · 가온", "담당 가 · 다온"]);
  assert.deepEqual(refs({ contact: people[1].value }), ["syn-2"]);
});

test("groups by day", () => {
  const { calls } = m.read(view([call("a"), call("b"), call("c", { at: "2026-12-23T09:00:00+09:00" })]));
  assert.deepEqual(m.byDay(calls).map(d => [d.day, d.calls.length]), [["2026-12-24", 2], ["2026-12-23", 1]]);
});

test("warnings", () => {
  const at = Date.parse("2026-12-25T12:00:00+09:00"), H = 3_600_000;
  assert.deepEqual(m.warnings(view([]), at + 24 * H), []);
  assert.match(m.warnings(view([]), at + 50 * H)[0], /2일/);
  assert.match(m.warnings(view([]), at - H)[0], /믿을 수 없/);
  assert.match(m.warnings(view([], { failed_batches: 1 }), at)[0], /1개/);
  assert.deepEqual(m.warnings(view([], { data_at: null }), at), ["아직 받은 자료가 없습니다."]);
});

test("a late answer does not reopen a locked screen, and expiry locks", async () => {
  let now = 0, answer;
  const locks = [];
  const session = new Session({ now: () => now, onLock: r => locks.push(r),
    fetch: () => new Promise(done => { answer = done; }) });
  const reply = () => answer({ ok: true, status: 200, json: async () => ({ expires_in: 10 }) });
  let waiting = session.load();
  session.lock("ended");
  reply();
  assert.equal(await waiting, null);
  assert.equal(session.open, false);
  waiting = session.load();
  reply();
  assert.ok(await waiting);
  now = 9_999; session.tick();
  now = 10_000; session.tick();
  assert.deepEqual(locks, ["ended", "expired"]);
});
