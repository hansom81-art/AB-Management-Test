// The rules and the server of the shared schedule, with made-up accounts. Run by tests/test_shared_schedule.py.
const assert = require("node:assert/strict");
const { world, OWNER, MATE, OTHER } = require("./shared_schedule_world.cjs");
const op = (n, more = {}) => ({ id: `op-test-${n}`, event: `plan-test-${n}`, act: "add", title: `가상 일정 ${n}`, kind: "work", start: "2026-12-29", end: "2026-12-29", who: "팀원 A", state: "plan", ...more });

(async () => {
  const S = await import("../docs/workspace/schedule.js");
  const rec = (n, more) => ({ at: "2026-12-28T01:00:00Z", by: "팀원 A", via: "app", ...op(n, more) });
  const one = more => S.replay([rec(1, more)]);

  // What is accepted and what is refused.
  for (const [good, more] of [[true, {}], [true, { end: "" }], [true, { start: "2026-12-29 09:00", end: "2026-12-29 10:00" }], [true, { start: "2026-12-31 22:00", end: "2027-01-01 06:00" }], [true, { start: "2028-02-29", end: "" }],
    [false, { start: "2026-12-29 09:00", end: "" }], [false, { start: "2026-02-30", end: "" }], [false, { end: "2026-12-28" }], [false, { start: "46385", end: "" }], [false, { start: "내일" }], [false, { title: " " }],
    [false, { start: "2026-12-29 09:00", end: "2026-12-29 09:00" }], [false, { start: "2026-12-29 24:00", end: "2026-12-30 01:00" }], [false, { kind: "몰라" }], [false, { state: "몰라" }], [false, { title: "가".repeat(101) }], [false, { by: "" }], [false, { at: "" }], [false, { id: "x" }], [false, { act: "constructor" }]]) {
    assert.equal(one(more).events.size === 1, good, JSON.stringify(more));
    assert.equal(one(more).odd.length === 0, good);
  }
  // The day that has passed changes no state; it is only pointed out.
  const old = one({ start: "2026-12-01", end: "2026-12-01" }).events.get("plan-test-1");
  assert.equal(old.state, "plan");
  assert.equal(S.nowPassed(old, "2026-12-28 09:00"), true);
  assert.equal(S.nowPassed(old, "2026-12-01 23:59"), false);
  // Sent again, twice the same, a second change of the same version, done and back.
  const two = S.replay([rec(1), rec(1), rec(2, { title: "가상  일정 1!" }), rec(3, { title: "가상 일정 1", who: "팀원 B" }),
    rec(4, { event: "plan-test-1", act: "edit", base: "1", state: "done", at: "2026-12-28T02:00:00Z" }), rec(5, { event: "plan-test-1", act: "edit", base: "1", title: "늦은 수정" })]);
  assert.equal(two.events.size, 2);
  assert.deepEqual(two.odd.map(o => o.code), ["twin", "late"]);
  assert.deepEqual([two.events.get("plan-test-1").doneAt, two.events.get("plan-test-1").rev], ["2026-12-28T02:00:00Z", 2]);
  // Days: several days, over a month's end, and midnight.
  const days = (more, month) => [...S.planDays(S.alive(one(more).events), month).keys()];
  assert.deepEqual(days({ start: "2026-12-30", end: "2027-01-02" }, "2026-12"), ["2026-12-30", "2026-12-31"]);
  assert.deepEqual(days({ start: "2026-12-30", end: "2027-01-02" }, "2027-01"), ["2027-01-01", "2027-01-02"]);
  assert.deepEqual(days({ start: "2026-11-29", end: "2026-12-01" }, "2026-11"), ["2026-11-29", "2026-11-30"]);
  assert.deepEqual(days({ start: "2026-12-29 22:00", end: "2026-12-30 00:00" }, "2026-12"), ["2026-12-29"]);
  assert.equal(S.seoul(Date.parse("2026-12-31T15:00:00Z")), "2027-01-01 00:00");
  // Written and read back is the same.
  const row = S.rowOf({ ...rec(1), base: "", place: "", text: "", link: "" });
  assert.deepEqual(row.slice(2, 9), ["등록", "2026-12-28T01:00:00Z", "팀원 A", "앱", "", "가상 일정 1", "업무"]);
  assert.equal(S.opsOf([Object.values(S.PLAN_COLUMNS), row, []]).length, 1);
  assert.throws(() => S.opsOf([["기록 ID"], row]), /열이 없습니다/);
  // Years of records.
  const many = Array.from({ length: 5000 }, (_, i) => rec(i, { title: `일 ${i}` })), t = process.cpuUsage();
  assert.equal(S.replay(many).events.size, 5000);
  const slow = process.cpuUsage(t).user / 1000; // not the time spent waiting for other programs (#325)
  assert.ok(slow < 5000, `${slow} ms`);
  console.log(`5000 records: ${Math.round(slow)} ms`);

  // The server. Nobody but the shared accounts reads or writes.
  const w = world();
  assert.throws(() => w.read(OWNER), /아직 준비되지/);
  w.team();
  assert.equal(w.as(OTHER).setup(), "이미 준비되어 있습니다.");
  assert.ok(w.requests.filter(r => r.addProtectedRange).every(r => !r.addProtectedRange.protectedRange.warningOnly));
  assert.match(w.tabs["GPT 안내"].flat().join(""), /다시 읽어/);
  const only = f => assert.throws(f, e => e.message === "승인된 팀원만 볼 수 있습니다. 이 화면을 연 Google 계정을 확인해 주세요.");
  const refused = email => { const rows = w.tabs["기록"].length; only(() => w.read(email)); only(() => w.save(email, op(9))); assert.equal(w.tabs["기록"].length, rows); };
  refused(OTHER);
  refused("");
  w.shared.add(OTHER); refused(OTHER); w.shared.delete(OTHER); // shared, but not on the team list
  w.shared.delete(MATE); refused(MATE); w.shared.add(MATE); // on the list, but no longer shared

  // One registers, the other sees it. The page cannot say who it is.
  assert.equal(w.save(OWNER, op(1, { by: "팀원 B", via: "voice", at: "2000-01-01T00:00:00Z", text: "=1+1" })).ok, true);
  let seen = w.read(MATE), now = S.replay(seen.ops).events.get("plan-test-1");
  assert.deepEqual([now.by, now.via, now.text, now.title], ["팀원 A", "app", "=1+1", "가상 일정 1"]);
  assert.deepEqual(Object.keys(w.read(MATE, seen.stamp)), ["same", "now"]);
  assert.ok(!JSON.stringify(seen).includes("@"), "no account in what the page gets");
  // A repeated request, the same thing again, somebody else's schedule, a stale change.
  assert.equal(w.save(OWNER, op(1)).ok, true);
  assert.equal(w.tabs["기록"].length, 2);
  assert.equal(w.save(MATE, op(2, { title: "가상일정 1" })).code, "twin");
  assert.equal(w.save(MATE, op(3, { event: "plan-test-1", act: "edit", base: 1, state: "done" })).code, "no");
  assert.equal(w.save(MATE, op(3, { event: "plan-test-1", act: "drop", base: 1 })).code, "no");
  assert.equal(w.save(OWNER, op(4, { event: "plan-test-1", act: "edit", base: 1, who: "팀원 B" })).ok, true);
  assert.equal(w.save(MATE, op(5, { event: "plan-test-1", act: "edit", base: 1, who: "팀원 B", state: "done" })).code, "late");
  assert.equal(w.save(MATE, op(6, { event: "plan-test-1", act: "edit", base: 2, who: "팀원 B", state: "done" })).ok, true); // now in charge
  assert.equal(w.tabs["기록"].length, 4);

  // GPT adds a row by voice; the other account sees it. A bad row is pointed out and changes nothing.
  const gpt = more => S.rowOf({ ...op(20), at: "2026-12-28 15:30", by: "팀원 B", via: "voice", ...more });
  w.tabs["기록"].push(gpt(), gpt(), gpt({ id: "op-test-21", event: "plan-test-21", start: "46385", end: "" }));
  seen = S.replay(w.read(OWNER).ops);
  assert.deepEqual([seen.events.get("plan-test-20").made, seen.events.get("plan-test-20").via, seen.odd.length], ["2026-12-28T06:30:00.000Z", "voice", 1]);
  // GPT writes in the middle of a save: not called saved.
  w.before = () => w.tabs["기록"].push(gpt({ id: "op-test-31", event: "plan-test-20", act: "edit", base: "1", title: "GPT가 먼저" }));
  const lost = w.save(OWNER, op(32, { event: "plan-test-20", act: "edit", base: 1, title: "앱이 나중" }));
  assert.deepEqual([lost.ok, lost.code], [false, "late"]);
  assert.equal(w.save(OWNER, op(32, { event: "plan-test-20", act: "edit", base: 1, title: "앱이 나중" })).ok, false);
  // The answer to a written record is lost: not called saved, and sending it again adds nothing.
  w.after = () => { throw new Error("Service unavailable"); };
  assert.equal(w.save(OWNER, op(40)).ok, false);
  const rows = w.tabs["기록"].length;
  assert.equal(w.save(OWNER, op(40)).ok, true);
  assert.equal(w.tabs["기록"].length, rows);
  // Only reading allowed, another save under way, deletion keeps its history.
  w.shared.delete(MATE); w.readers.add(MATE);
  assert.match(w.save(MATE, op(41)).why, /쓰는 권한이 없습니다/);
  w.locked = true;
  assert.match(w.save(OWNER, op(42)).why, /저장하는 중/);
  w.locked = false;
  assert.equal(w.save(OWNER, { id: "op-test-43", event: "plan-test-40", act: "drop", base: 1 }).ok, true);
  now = S.replay(w.read(OWNER).ops).events.get("plan-test-40");
  assert.deepEqual([now.dropped, now.title, now.history.length], [true, "가상 일정 40", 2]);
  w.tabs["팀원"].push(["third@example.com", "팀원 A", "팀원"]);
  assert.throws(() => w.read(OWNER), /같은 이름/);
  assert.match(w.as(OWNER).doGet().html, /공동 일정/);
  assert.doesNotMatch(w.as(OTHER).doGet().html, /SYNTHETIC|@example/);
  console.log("shared schedule checks passed");
})().catch(error => { console.error(error); process.exitCode = 1; });
