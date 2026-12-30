// A sign-in from Google is good for one session (#368): also when Google empties its cache early, and when it is sent twice at the same moment. Run by tests/test_staff_gate.py.
const assert = require("node:assert/strict");
const { world } = require("./staff_gate_world.cjs");
const code = a => a.code ?? "ok", failed = [], check = (name, work) => { try { work(); } catch (error) { failed.push(`${name}: ${error.message}`); } };
const sessions = w => Object.keys(w.props).filter(k => k.startsWith("s.")).length;

check("cache emptied after use", () => {
  const w = world().ready(), token = w.token(w.people.a);
  assert.equal(code(w.post("login", { token })), "ok");
  w.cache.clear();
  assert.equal(code(w.post("login", { token })), "login");
});
check("sent twice at once", () => {
  const w = world().ready(), token = w.token(w.people.a), before = sessions(w);
  let inner; // both have passed the first check, as if neither had seen the other in the cache; the second gets the lock first
  w.waiting = () => { w.cache.clear(); inner = w.post("login", { token }); };
  assert.deepEqual([code(w.post("login", { token })), code(inner)].sort(), ["login", "ok"]);
  assert.equal(sessions(w), before + 1);
});
check("stopped while waiting for the lock", () => {
  const w = world().ready(), token = w.token(w.people.a), before = sessions(w);
  w.waiting = () => { w.edit("직원 가", { on: false }); };
  assert.equal(code(w.post("login", { token })), "no");
  assert.equal(sessions(w), before);
});
check("cache emptied: sessions, stopping and signing in go on", () => {
  const w = world().ready(), s = w.login(w.people.a).session, me = () => code(w.post("me", { session: s }));
  w.cache.clear(); assert.equal(me(), "ok");
  assert.equal(code(w.login(w.people.b)), "ok");
  w.edit("직원 가", { on: false }); w.cache.clear(); assert.equal(me(), "login");
});
check("what is kept about used sign-ins does not grow", () => {
  const w = world().ready(), used = () => Object.keys(w.props).filter(k => k.startsWith("n.")).length;
  for (let i = 0; i < 5; i++) w.login(w.people.stranger);
  assert.ok(used() <= 1, "nothing is kept for a refused account");
  for (let i = 0; i < 5; i++) w.login(w.people.a);
  w.ahead += 2 * 3600e3; w.login(w.people.a);
  assert.equal(used(), 1);
});
if (failed.length) { console.error(failed.join("\n")); process.exit(1); }
console.log("ok");
