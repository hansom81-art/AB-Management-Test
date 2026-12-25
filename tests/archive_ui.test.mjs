// Run by tests/test_archive_ui.py. Synthetic data only.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { byDay, dayOf, read, search } from "../prototypes/archive-ui/web/model.js";
import { Session } from "../prototypes/archive-ui/web/session.js";

const load = (change = () => {}) => {
  const data = JSON.parse(readFileSync(new URL("../prototypes/archive-ui/synthetic.json", import.meta.url)));
  change(data);
  return read(data);
};
const ids = list => list.map(r => r.id).join(" ");

test("days follow the Korean calendar", () => {
  assert.equal(dayOf(Date.parse("2026-03-01T15:30:00Z") / 1000), "2026-03-02");
  assert.equal(dayOf(Date.parse("2026-03-01T14:59:59Z") / 1000), "2026-03-01");
  const days = byDay(load(d => { d.timeline[0].day = null; }).records);
  assert.equal(days[0].day, "2026-12-20");
  assert.equal(ids(days.find(d => d.day === "2026-02-09").records), "5 6");
  assert.equal(ids(days.find(d => d.day === "2026-02-10").records), "7");
  assert.equal(days.at(-1).day, null);
});

test("the same question on different days is shown with what followed each time", () => {
  const [first] = load().repeats;
  assert.deepEqual(first.records.map(r => [r.record.day, r.record.id, r.next.id]),
    [["2025-11-03", 1, 2], ["2026-02-09", 5, 6]]);
  const last = load(d => { d.timeline = d.timeline.filter(t => t.refs[0].id !== 2); }).repeats[0];
  assert.equal(last.records[0].next, null);
});

test("search needs every word and the passage", () => {
  const { records } = load();
  assert.equal(ids(search(records, " 막막할  기도 ", "")), "3 12");
  assert.equal(ids(search(records, "식탁", "시편 23")), "15");
  assert.equal(search(records, "식탁".normalize("NFD"), "시편 23").length, 1);
  assert.equal(search(records, "", "").length, records.length);
  assert.equal(search(records, "없는낱말", "").length, 0);
});

test("one line can stand for the same text from two sources", () => {
  const view = load(d => { d.timeline[6].refs.unshift({ id: 99, ref: "other/x/1" }); });
  assert.equal(view.marks.find(m => m.message === 7).record.id, 99);
});

test("statements without their evidence are not shown, but the user's own marks stay", () => {
  const view = load(d => { d.timeline = d.timeline.filter(t => ![1, 7].includes(t.refs[0].id)); });
  assert.deepEqual(view.inferences, []);
  assert.equal(view.repeats.length, 1);
  assert.equal(view.marks.find(m => m.message === 7).record, null);
});

test("refuses data that is not marked synthetic", () => {
  assert.throws(() => load(d => { delete d.synthetic; }), /합성 데이터만/);
  assert.throws(() => load(d => { d.schema = "other"; }), /형식/);
});

function setup(answer) {
  const s = { time: 0, locks: [], calls: [] };
  s.session = new Session({
    now: () => s.time, onLock: r => s.locks.push(r),
    fetch: async (path, options) => { s.calls.push(`${options.method} ${path}`); return answer(path, options, s); },
  });
  return s;
}
const ok = data => ({ ok: true, status: 200, type: "basic", json: async () => data });

test("locks at the server's deadline even without a connection", async () => {
  let online = true;
  const s = setup(() => { if (!online) throw new TypeError("offline"); return ok({ expires_in: 600 }); });
  await s.session.load();
  online = false;
  s.time = 599_000;
  assert.equal(await s.session.check(), true);
  s.session.tick();
  assert.deepEqual(s.locks, []);
  s.time = 600_000;
  s.session.tick();
  assert.deepEqual(s.locks, ["expired"]);
});

test("a refused session or a login redirect locks the screen", async () => {
  for (const bad of [{ ok: false, status: 401 }, { ok: false, status: 0, type: "opaqueredirect" }]) {
    let reply = ok({ expires_in: 600 });
    const s = setup(() => reply);
    await s.session.load();
    reply = bad;
    assert.equal(await s.session.check(), false);
    assert.deepEqual(s.locks, ["expired"]);
  }
});

test("activity is reported at most once a minute", async () => {
  const s = setup(() => ok({ expires_in: 600 }));
  await s.session.load();
  for (s.time = 0; s.time <= 180_000; s.time += 1000) await s.session.touch();
  assert.equal(s.calls.filter(c => c === "GET api/session").length, 2);
});

test("an answer that arrives after logout does not reopen the screen", async () => {
  let release;
  const s = setup((path, options) => options.method === "GET"
    ? new Promise(r => { release = () => r(ok({ expires_in: 600 })); }) : ok({}));
  const late = s.session.load();
  await s.session.end();
  release();
  assert.equal(await late, null);
  assert.equal(s.session.open, false);
});

test("logout clears the screen first and says when it was not confirmed", async () => {
  const s = setup(() => { throw new TypeError("offline"); });
  await s.session.end();
  assert.deepEqual(s.locks, ["ended", "unconfirmed"]);
});
