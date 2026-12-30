// Whose a shared schedule is (#368): the account decides, never the name, the address or what the page or the shared sheet says. Run by tests/test_staff_gate.py.
const assert = require("node:assert/strict");
const { world, PLANS } = require("./staff_gate_world.cjs");
const code = a => a.code ?? "ok", other = { sub: "777", email: "other@gmail.com" };
const base = { act: "add", base: "", title: "가상 점검", kind: "check", start: "2026-12-31", end: "2026-12-31", who: "", state: "plan" };
let n = 0;
function team() {
  const w = world().ready(), s = { a: w.login(w.people.a).session, b: w.login(w.people.b).session };
  const id = name => w.member(name).id, all = who => w.post("planRead", { session: who }), last = () => all(w.owner).ops.length;
  const rev = event => 1 + all(w.owner).ops.filter(o => o.event === event && o.act !== "add").length;
  const add = (who, event, more = {}) => w.post("planSave", { session: who, op: { ...base, id: `op-add-${++n}`, event, title: `가상 ${event}`, ...more } });
  const edit = (who, event, more = {}) => w.post("planSave", { session: who, op: { ...base, title: `가상 ${event} ${++n}`, id: `op-edit-${n}`, event, act: "edit", base: rev(event), ...more } });
  const drop = (who, event) => w.post("planSave", { session: who, op: { id: `op-drop-${++n}`, event, act: "drop", base: rev(event) } });
  const tie = (event, more, who = w.owner) => w.post("planTie", { session: who, event, base: rev(event), ...more });
  /** A record by another writer of the shared sheet: its own app, GPT, a hand. */
  const outside = row => w.books[PLANS]["기록"].push([`op-out-${++n}`, row.event, row.act ?? "등록", row.at ?? new Date(Date.now() + n).toISOString(), row.by, "GPT 글", row.base ?? "", row.title ?? "가상 외부", "점검", "2026-12-30", "2026-12-30", row.who ?? "", "", "", "예정", ""]);
  return { w, s, id, all, last, rev, add, edit, drop, tie, outside };
}

{ // A name given to somebody else takes nothing along, and a new name loses nothing. The one in charge likewise.
  const { w, s, id, all, add, edit, drop } = team();
  assert.equal(code(add(s.a, "ev-mine-1")), "ok");
  assert.equal(code(add(w.owner, "ev-charge-1", { who: "직원 가", whoId: id("직원 가") })), "ok");
  assert.deepEqual(all(s.a).mine, ["ev-mine-1", "ev-charge-1"]);
  assert.deepEqual(all(s.b).mine, []);
  w.edit("직원 가", { name: "직원 다" }); w.edit("직원 나", { name: "직원 가" });
  for (const event of ["ev-mine-1", "ev-charge-1"]) {
    assert.equal(code(edit(s.b, event, { who: event === "ev-charge-1" ? "직원 가" : "" })), "own", event);
    assert.equal(code(drop(s.b, event)), "own", event);
  }
  assert.deepEqual([all(s.a).mine, all(s.b).mine], [["ev-mine-1", "ev-charge-1"], []]);
  assert.equal(code(edit(s.a, "ev-mine-1")), "ok");
  assert.equal(code(edit(s.a, "ev-charge-1", { who: "직원 가" })), "ok");
  // The words stay, and so does the account: sending the number of the new bearer of the same name changes nothing.
  assert.equal(code(edit(w.owner, "ev-charge-1", { who: "직원 가", whoId: id("직원 가") })), "ok");
  assert.equal(code(edit(s.b, "ev-charge-1", { who: "직원 가" })), "own");
  assert.equal(code(edit(s.a, "ev-charge-1", { who: "직원 가" })), "ok");
}
{ // A list on the screen from before the names changed: refused, not given to the wrong person.
  const { w, s, id, last, add } = team(), was = id("직원 나"), before = last();
  w.edit("직원 나", { name: "직원 라" });
  assert.equal(code(add(s.a, "ev-stale-1", { who: "직원 나", whoId: was })), "who");
  for (const whoId of ["made-up", { a: 1 }, 5]) assert.equal(code(add(s.a, "ev-stale-1", { who: "직원 라", whoId })), "who");
  w.edit("직원 라", { can: ["request"] });
  assert.equal(code(add(s.a, "ev-stale-1", { who: "직원 라", whoId: was })), "who"); // may not use the schedule
  assert.equal(last(), before);
  assert.equal(code(add(s.a, "ev-stale-1", { who: "직원 라" })), "ok"); // only a name: shown, without a right
  assert.equal(w.post("planRead", { session: w.owner }).ties["ev-stale-1"].who, "");
}
{ // Another Google account in the same entry inherits nothing: schedules, requests, sign-ins. The first account, back again, has its own.
  const { w, s, id, all, add, edit } = team();
  add(s.a, "ev-mine-2"); add(w.owner, "ev-charge-2", { who: "직원 가", whoId: id("직원 가") });
  w.post("ask", { session: s.a, ask: { id: "ask-00000001", title: "가상 이전 요청" } });
  w.edit("직원 가", { email: other.email });
  assert.equal(code(edit(s.a, "ev-mine-2")), "login");
  const next = w.login(other).session;
  assert.deepEqual(all(next).mine, []);
  for (const event of ["ev-mine-2", "ev-charge-2"]) assert.equal(code(edit(next, event, { who: event === "ev-charge-2" ? "직원 가" : "" })), "own");
  assert.deepEqual([w.post("asked", { session: next }).mine, w.post("status", { session: next }).mine], [[], []]);
  assert.equal(code(w.post("ask", { session: next, ask: { id: "ask-00000001", title: "가상 이전 요청" } })), "bad");
  assert.deepEqual(all(w.owner).ties["ev-mine-2"], { by: "", who: "" });
  add(next, "ev-next-2");
  w.edit("직원 가", { email: w.people.a.email });
  const back = w.login(w.people.a).session;
  assert.deepEqual(all(back).mine, ["ev-mine-2", "ev-charge-2"]);
  assert.equal(w.post("asked", { session: back }).mine.length, 1);
  // Nothing on the page tells the numbers that own.
  assert.ok(!/"(acct|was|sub)"/.test(JSON.stringify([all(back), all(w.owner), w.post("members", { session: w.owner }), w.post("me", { session: back })])));
}
{ // Rights taken away stop the owner of a schedule too, also while waiting for the lock. Approved again, the same account has them again.
  const { w, s, all, last, add, edit } = team();
  add(s.a, "ev-stop-1");
  w.edit("직원 가", { can: ["request"] }); assert.equal(code(edit(s.a, "ev-stop-1")), "denied");
  w.edit("직원 가", { can: ["request", "plan"] }); assert.equal(code(edit(s.a, "ev-stop-1")), "ok");
  const before = last(), key = `m.${w.member("직원 가").id}`, kept = w.props[key], op = { ...base, id: "op-late-1", event: "ev-stop-1", act: "edit", base: 2, title: "가상 늦음" };
  w.waiting = () => { w.props[key] = JSON.stringify({ ...JSON.parse(kept), on: false, turn: 9 }); };
  assert.equal(code(w.post("planSave", { session: s.a, op })), "login");
  assert.equal(last(), before);
  w.props[key] = kept;
  w.edit("직원 가", { on: false }); w.edit("직원 가", { on: true });
  assert.deepEqual(all(w.login(w.people.a).session).mine, ["ev-stop-1"]);
}
{ // Schedules from before, or written elsewhere: read by all, changed by administrators only, until one says whose they are.
  const { w, s, id, all, edit, drop, tie, outside } = team();
  outside({ event: "ev-old-1", by: "직원 가", who: "직원 나" });
  assert.deepEqual([all(s.a).ops.length, all(s.a).mine, all(s.b).mine], [1, [], []]);
  for (const who of [s.a, s.b]) { assert.equal(code(edit(who, "ev-old-1", { who: "직원 나" })), "own"); assert.equal(code(drop(who, "ev-old-1")), "own"); }
  assert.equal(code(edit(w.owner, "ev-old-1", { who: "직원 나" })), "ok");
  assert.equal(code(edit(s.b, "ev-old-1", { who: "직원 나" })), "own", "an administrator's other change hands over nothing");
  assert.equal(code(tie("ev-old-1", { by: id("직원 가") }, s.a)), "denied");
  assert.ok(!("ties" in all(s.a)));
  assert.equal(code(w.post("planTie", { session: w.owner, event: "ev-old-1", base: 1, by: id("직원 가") })), "late");
  assert.equal(code(tie("ev-none-1", {})), "gone");
  assert.equal(code(tie("ev-old-1", { by: "made-up" })), "bad");
  const done = tie("ev-old-1", { who: id("직원 나") });
  assert.deepEqual(done.all.ties["ev-old-1"], { by: "", who: id("직원 나") });
  assert.deepEqual([all(s.a).mine, all(s.b).mine], [[], ["ev-old-1"]]);
  tie("ev-old-1", { by: id("직원 가") });
  assert.deepEqual([all(s.a).mine, all(s.b).mine], [["ev-old-1"], ["ev-old-1"]]);
  assert.equal(code(edit(s.b, "ev-old-1", { who: "직원 나" })), "ok");
  tie("ev-old-1", { who: "" }); assert.deepEqual([all(s.a).mine, all(s.b).mine], [["ev-old-1"], []]);
  assert.ok(w.books.BOOK["관리 이력"].some(r => /계정 연결 ev-old-1/.test(r[3])));
  assert.equal(w.books[PLANS]["기록"][0].length, 16, "the shared sheet keeps its columns");
}
{ // Somebody else's record that names another one in charge ends the old right and gives none, also when the name comes back.
  const { w, s, id, all, add, edit, outside } = team();
  add(w.owner, "ev-out-1", { who: "직원 가", whoId: id("직원 가") });
  outside({ event: "ev-out-1", act: "수정", base: 1, by: "직원 나", who: "직원 나" });
  assert.deepEqual([all(s.a).mine, all(s.b).mine], [[], []]);
  outside({ event: "ev-out-1", act: "수정", base: 2, by: "직원 나", who: "직원 가" });
  assert.deepEqual([all(s.a).mine, all(s.b).mine], [[], []]);
  assert.equal(code(edit(w.owner, "ev-out-1", { who: "직원 나", whoId: id("직원 나") })), "ok");
  assert.deepEqual([all(s.a).mine, all(s.b).mine], [[], ["ev-out-1"]]);
}
{ // Two at once, and lost answers: one wins, the other is told, and a row of accounts without its record gives nothing.
  const { w, s, id, all, last, add, edit, outside } = team();
  add(s.a, "ev-both-1", { who: "직원 나", whoId: id("직원 나") });
  const at = who => w.post("planSave", { session: who, op: { ...base, id: `op-both-${++n}`, event: "ev-both-1", act: "edit", base: 1, title: `가상 동시 ${n}`, who: "직원 나" } });
  assert.deepEqual([code(at(s.a)), code(at(s.b))], ["ok", "late"]);
  const op = { ...base, id: "op-lost-1", event: "ev-lost-1", title: "가상 잃은 응답" };
  w.breakAppend = PLANS; // written, but the answer was lost
  assert.equal(code(w.post("planSave", { session: s.a, op })), "error");
  assert.equal(code(w.post("planSave", { session: s.a, op })), "ok");
  assert.ok(all(s.a).mine.includes("ev-lost-1") && !all(s.b).mine.includes("ev-lost-1"));
  w.breakAppend = "BOOK"; // the accounts were written, the schedule was not
  const before = last();
  assert.equal(code(add(s.a, "ev-half-1")), "error"); assert.equal(last(), before);
  outside({ event: "ev-half-1", by: "직원 나" });
  assert.ok(!all(s.a).mine.includes("ev-half-1"), "the row belongs to a record that never came");
  // The same half way with a change of the one in charge: the earlier one stays.
  w.breakAppend = "BOOK";
  assert.equal(code(edit(s.a, "ev-both-1", { who: "직원 가", whoId: id("직원 가") })), "error");
  assert.ok(all(s.b).mine.includes("ev-both-1"));
}
{ // Many schedules stay quick.
  const { w, outside, tie, all, id } = team();
  for (let i = 0; i < 3000; i++) outside({ event: `ev-many-${i}`, by: "직원 가", title: `가상 ${i}` });
  tie("ev-many-7", { by: id("직원 가") });
  for (let i = 0; i < 3000; i++) w.books.BOOK["일정 계정"].push([`ev-many-${i}`, "1", "x", "", "", "", ""]);
  const began = process.cpuUsage(); assert.equal(Object.keys(all(w.owner).ties).length, 3000);
  assert.ok(process.cpuUsage(began).user / 1000 < 1500);
}
console.log("ok");
