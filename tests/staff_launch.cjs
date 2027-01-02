// Before and around real use (#374): closed until its own address and the access are approved, stopped at once, and every kind of account at every request.
// Made-up accounts, stand-ins for Google. Run by tests/test_staff_gate.py.
const assert = require("node:assert/strict");
const { world, HOME, GATE, CLIENT, REQUESTS, PLANS } = require("./staff_gate_world.cjs");
const code = a => a.code ?? "ok", ACTS = ["hello", "login", "me", "out", "status", "asked", "ask", "planRead", "planSave", "planTie", "members", "member", "settings", "connect", "table", "mods", "mod"];
const SHARED = "https://hansom81-art.github.io", failed = [];
const check = (name, work) => { try { work(); } catch (error) { failed.push(`${name}: ${error.message}`); } };
const sessions = w => Object.keys(w.props).filter(k => k.startsWith("s.")).length;

check("the published code opens for nobody, wherever the page says it is", () => {
  const w = world(null);
  assert.throws(() => w.setup(), /전용 주소/);
  assert.deepEqual([w.props, w.books], [{}, {}], "nothing is made");
  Object.assign(w.props, { clientId: CLIENT, key: "k", access: "모든 사용자" }); // even with everything else in place
  for (const from of [undefined, "", null, SHARED, HOME, "null"]) for (const act of ACTS) assert.equal(code(w.post(act, { from })), "closed", `${act} ${from}`);
  assert.ok(!w.front().includes(GATE));
});
check("the address shared with the other apps is refused even if somebody enters it", () => {
  const w = world(SHARED);
  assert.throws(() => w.setup(), /전용 주소/);
  w.props.access = "모든 사용자";
  assert.equal(code(w.post("hello", { from: SHARED })), "closed");
});
check("approved address, access not approved: closed, and no sheet is read", () => {
  const w = world().ready(), session = w.login(w.people.a).session;
  for (const value of [undefined, "", "나만", "모든 사용자 ", "true"]) {
    if (value === undefined) delete w.props.access; else w.props.access = value;
    w.reads.length = 0;
    for (const act of ACTS) assert.equal(code(w.post(act, { session })), "closed", `${act} ${value}`);
    assert.deepEqual(w.reads, []);
    assert.ok(!w.front().includes(GATE));
  }
  w.props.access = "모든 사용자";
  assert.equal(code(w.post("me", { session })), "ok");
  // A page on another address, also an older one that does not say where it is.
  for (const from of [SHARED, undefined, "", `${HOME}/`, `${HOME}.evil.example`, { a: 1 }]) assert.equal(code(w.post("me", { session, from })), "closed");
});
check("halt: everybody out at once, nothing lost, and open again only by hand", () => {
  const w = world().ready(), a = w.login(w.people.a, { stay: true }).session;
  w.post("ask", { session: a, ask: { id: "ask-00000001", title: "가상 요청" } });
  const members = Object.entries(w.props).filter(([k]) => k.startsWith("m.")), books = JSON.stringify(w.books);
  assert.throws(() => w.haltAsVisitor(), /소유자가/);
  assert.equal(code(w.post("me", { session: a })), "ok");
  assert.match(w.halt(), /멈췄습니다/);
  for (const s of [a, w.owner]) assert.equal(code(w.post("me", { session: s })), "closed");
  assert.equal(sessions(w), 0);
  assert.equal(JSON.stringify(w.books), books);
  assert.deepEqual(Object.entries(w.props).filter(([k]) => k.startsWith("m.")), members);
  w.setup(); assert.equal(code(w.post("hello")), "closed", "setup does not open it");
  w.props.access = "모든 사용자";
  assert.equal(code(w.post("me", { session: a })), "login", "a sign-in from before stays dead");
  const again = w.login(w.people.a).session;
  assert.equal(w.post("asked", { session: again }).mine.length, 1, "the same account has its own again");
});
check("halt while others wait for the lock, or hold it", () => {
  const w = world().ready(), a = w.login(w.people.a).session, before = JSON.stringify(w.books), token = w.token(w.people.b);
  w.waiting = () => w.halt();
  assert.equal(code(w.post("login", { token })), "closed");
  assert.equal(sessions(w), 0);
  w.props.access = "모든 사용자";
  const s = w.login(w.people.a).session;
  w.waiting = () => w.halt();
  assert.equal(code(w.post("ask", { session: s, ask: { id: "ask-00000009", title: "가상 늦은 요청" } })), "closed");
  assert.equal(JSON.stringify(w.books), before);
  w.props.access = "모든 사용자"; w.login(w.people.a);
  w.busy = true; w.halt(); w.busy = false;
  assert.equal(sessions(w), 0);
});
check("stopped or demoted while waiting for the lock: nothing is written", () => {
  const w = world().ready(), a = w.login(w.people.a).session, asks = () => w.books.BOOK["업무 요청"].length;
  const n = asks();
  w.waiting = () => w.edit("직원 가", { on: false });
  assert.equal(code(w.post("ask", { session: a, ask: { id: "ask-00000001", title: "가상 요청" } })), "login");
  assert.equal(asks(), n);
  w.edit("직원 가", { on: true });
  const s = w.login(w.people.a).session;
  w.waiting = () => w.edit("직원 가", { can: ["status"] });
  assert.equal(code(w.post("ask", { session: s, ask: { id: "ask-00000002", title: "가상 요청" } })), "denied");
  assert.equal(asks(), n);
  w.edit("직원 나", { role: "admin" });
  const b = w.login(w.people.b).session, target = w.member("직원 가");
  w.waiting = () => w.edit("직원 나", { role: "member" });
  assert.equal(code(w.post("member", { session: b, id: target.id, member: { ...target, scope: "all" } })), "denied");
  assert.deepEqual(w.member("직원 가").scope, ["가상 1부서"]);
});
check("every kind of account at every request", () => {
  const w = world().ready();
  w.edit("직원 나", { scope: ["가상 2부서"], can: ["request", "status", "plan"] });
  const add = (email, name, more) => w.post("member", { session: w.owner, member: { email, name, dept: "", role: "member", on: true, can: ["request", "status", "plan", "journal"], scope: "all", ...more } });
  const admin = { sub: "501", email: "admin@gmail.com" }, stopped = { sub: "502", email: "stopped@gmail.com" };
  add(admin.email, "부관리자", { role: "admin" }); add(stopped.email, "직원 정지");
  const old = w.login(stopped).session; w.edit("직원 정지", { on: false });
  const who = { owner: w.owner, admin: w.login(admin).session, a: w.login(w.people.a).session, b: w.login(w.people.b).session, stopped: old, none: w.login(w.people.stranger).session };
  assert.equal(code(w.login(stopped)), "no");
  const table = { me: "ok ok ok ok login login", status: "ok ok ok ok login login", asked: "ok ok ok ok login login", planRead: "ok ok ok ok login login", planTie: "gone gone denied denied login login",
    members: "ok ok denied denied login login", member: "bad bad denied denied login login", settings: "ok denied denied denied login login", mods: "ok denied denied denied login login", mod: "bad denied denied denied login login", table: "denied denied denied denied login login" };
  for (const [act, want] of Object.entries(table)) assert.equal(Object.values(who).map(session => code(w.post(act, { session }))).join(" "), want, act);
  // Departments: each their own, in both directions, and the numbers of nobody.
  const rows = s => w.post("status", { session: s }).rows.map(r => r.title);
  assert.deepEqual([rows(who.a), rows(who.b), rows(who.admin)], [["가상 전구 교체"], ["가상 의자 수리"], ["가상 전구 교체", "가상 의자 수리"]]);
  w.edit("직원 가", { scope: ["가상 2부서"] }); assert.deepEqual(rows(who.a), ["가상 의자 수리"], "from the next request on");
  w.edit("직원 가", { scope: [] }); assert.deepEqual(rows(who.a), []);
  // Schedules: each their own, administrators all, both ways round.
  const op = (n, event, more) => ({ id: `op-0000${n}`, event, act: "add", base: "", title: `가상 ${event}`, kind: "check", start: "2026-12-31", end: "2026-12-31", who: "", state: "plan", ...more });
  const save = (s, o) => code(w.post("planSave", { session: s, op: o }));
  assert.deepEqual([save(who.a, op(11, "ev-of-a-01")), save(who.b, op(12, "ev-of-b-01"))], ["ok", "ok"]);
  assert.deepEqual([save(who.b, op(13, "ev-of-a-01", { act: "edit", base: 1 })), save(who.a, op(14, "ev-of-b-01", { act: "drop", base: 1 }))], ["own", "own"]);
  assert.deepEqual([save(who.admin, op(15, "ev-of-a-01", { act: "edit", base: 1, title: "가상 관리자 수정" })), save(who.stopped, op(16, "ev-of-c-01")), save(who.none, op(17, "ev-of-d-01"))], ["ok", "login", "login"]);
  // Nobody's answer carries an account number of Google's, a sheet's address or another person's address.
  const seen = JSON.stringify([who.a, who.b].flatMap(session => ["me", "status", "asked", "planRead"].map(act => w.post(act, { session }))));
  for (const secret of [REQUESTS, PLANS, "BOOK", "SYNTHETIC-LEDGER", "owner@gmail.com", "admin@gmail.com", '"sub"', "가명"]) assert.ok(!seen.includes(secret), secret);
});
check("the owner's rights are used for the three sheets and one address of Google's only", () => {
  const w = world().ready(), a = w.login(w.people.a).session;
  w.reads.length = w.writes.length = 0;
  for (const act of ACTS) w.post(act, { session: a, id: "SYNTHETIC-OTHER-SHEET-0001", requests: "SYNTHETIC-OTHER-SHEET-0001", ask: { id: "ask-00000001", title: "가상" }, op: {} });
  const s = w.login(w.people.a).session;
  w.post("ask", { session: s, ask: { id: "ask-00000001", title: "가상" } }); w.post("status", { session: s });
  assert.ok(w.reads.length && w.reads.every(id => ["BOOK", REQUESTS, PLANS].includes(id)), w.reads.join());
  assert.ok(w.writes.length && !w.writes.includes(REQUESTS), "the shared requests are only read");
  assert.deepEqual([...new Set(w.asked)], ["https://www.googleapis.com/oauth2/v3/certs"]);
});
check("the same account under a new address keeps its number, and is told by that address", () => {
  const w = world().ready(), first = w.login(w.people.a), renamed = { sub: w.people.a.sub, email: "renamed@gmail.com" }, next = w.login(renamed);
  assert.deepEqual([first.me.email, next.me.email, next.me.id], [w.people.a.email, renamed.email, first.me.id]);
  assert.equal(w.member("직원 가").email, w.people.a.email, "what was approved stays");
  assert.equal(code(w.login({ sub: "888", email: renamed.email })), "no", "the address alone opens nothing");
  assert.equal(w.login(w.people.a).me.email, w.people.a.email);
});
if (failed.length) { console.error(failed.join("\n")); process.exit(1); }
console.log("ok");
