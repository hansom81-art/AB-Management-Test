// The server of the staff gate: who gets in, what each may see and change, and what stops at once. Run by tests/test_staff_gate.py.
const assert = require("node:assert/strict");
const { world, HOME, CLIENT, GATE, REQUESTS, PLANS } = require("./staff_gate_world.cjs");
const DAY = 864e5, code = a => a.code ?? "ok", mail = "@company.example";

// Nobody becomes an administrator by coming first, and a visitor cannot run the owner's functions.
{
  const w = world();
  assert.equal(code(w.post("hello")), "closed");
  assert.throws(() => w.setupAsVisitor(), /소유자가/);
  assert.deepEqual(w.props, { home: HOME });
  w.setup(); w.props.access = "모든 사용자";
  assert.equal(code(w.post("hello")), "setup"); // no client id yet
  w.props.clientId = CLIENT;
  assert.equal(code(w.login(w.people.stranger)), "no");
  assert.equal(code(w.login(w.people.owner)), "ok");
  const book = JSON.stringify(w.props);
  w.setup();
  assert.equal(JSON.stringify(w.props), book); // again: no change
  assert.ok(w.front().includes(`${HOME}/staff/#${GATE}`) && !/<|google\.script/.test(w.front()));
}
// The owner whose mailbox is not Google's: only the editor confirms them.
{
  const w = world(), me = { sub: "100", email: "owner@gmail.com" };
  w.identity = `x.${Buffer.from(JSON.stringify({ sub: "100" })).toString("base64url")}.x`;
  w.setup(); w.props.clientId = CLIENT; w.props.access = "모든 사용자";
  assert.equal(code(w.login({ ...me, sub: "666" })), "no"); // the same address, another account
  assert.equal(code(w.login(me)), "ok");
}
// Tokens: only a fresh one, signed by Google, for this app, used once.
{
  const w = world().ready(), a = w.people.a, t = (change, how) => code(w.post("login", { token: w.token(a, change, how) }));
  const past = Math.floor(Date.now() / 1000) - 10;
  for (const change of [{ aud: "other" }, { iss: "https://example.com" }, { exp: past }, { iat: past + 9999 }, { email_verified: false }, { email_verified: "true" }, { nonce: "1.2.3" }, { nonce: "" }, { sub: "" }, { sub: 5 }]) assert.equal(t(change), "login", JSON.stringify(change));
  for (const how of [{ forged: true }, { head: { alg: "none" } }, { head: { alg: "HS256" } }, { head: { kid: "zz" } }, { body: { sub: "100", email: "owner@gmail.com" } }]) assert.equal(t({}, how), "login", JSON.stringify(how));
  for (const token of ["", "a.b.c", "..", null, {}, "x".repeat(9000), `${w.token(a)}x`]) assert.equal(code(w.post("login", { token })), "login");
  const asked = w.fetched;
  for (let i = 0; i < 20; i++) t({}, { head: { kid: `made-up-${i}` } });
  assert.ok(w.fetched - asked <= 1, "made-up keys do not make it ask Google each time");
  const token = w.token(a);
  assert.equal(code(w.post("login", { token })), "ok");
  assert.equal(code(w.post("login", { token })), "login", "used twice");
  const late = w.post("hello").nonce;
  w.ahead += 3601e3;
  assert.equal(t({ nonce: late }), "login");
  w.ahead += DAY;
  assert.equal(t(), "ok"); // the kept keys ran out: asked again
}
// Not approved: no data, no sheet read, nothing written down, and nothing said about whether the address is known.
{
  const w = world().ready();
  w.edit("직원 나", { on: false });
  w.reads.length = 0;
  const before = JSON.stringify(w.props), [one, two] = [w.login(w.people.stranger), w.login(w.people.b)];
  assert.deepEqual(one, two);
  assert.deepEqual(Object.keys(one).sort(), ["code", "ok", "why"]);
  assert.equal(JSON.stringify(w.props), before);
  for (const act of ["me", "out", "status", "asked", "ask", "planRead", "planSave", "members", "member", "settings", "connect"]) for (const session of [undefined, "", "made-up", "__proto__", { a: 1 }]) assert.equal(code(w.post(act, { session })), "login", act);
  assert.deepEqual(w.reads, []);
  for (const act of ["constructor", "__proto__", "toString", "setup", "doGet", "", 5, null]) assert.equal(code(w.post(act)), "bad");
  for (const body of ["", "x", "null", "[]", "5"]) assert.equal(JSON.parse(w.raw(body)).ok, false);
}
// Roles: a member reaches only what was given; an administrator reaches the shared work; the owner's links go to the owner only.
{
  const w = world().ready(), a = w.login(w.people.a), b = w.login(w.people.b), o = w.login(w.people.owner), as = (who, act, more) => w.post(act, { session: who.session, ...more });
  assert.equal(o.links.ledger, "https://script.google.com/macros/s/SYNTHETIC-LEDGER/exec");
  assert.ok(!("links" in a));
  for (const act of ["members", "member", "settings", "connect"]) assert.equal(code(as(a, act)), "denied");
  // Of the shared requests: own department only, without names, details and numbers. Nobody gets an address of a sheet.
  const seen = as(a, "status"), text = JSON.stringify([a, b, seen, as(b, "status"), as(a, "planRead"), as(a, "asked"), as(a, "me")]);
  assert.deepEqual(seen.rows.map(r => r.title), ["가상 전구 교체"]);
  for (const secret of ["비밀 상세", "가명", "0001", "가상 의자", REQUESTS, PLANS, "SYNTHETIC-LEDGER", "BOOK"]) assert.ok(!text.includes(secret), secret);
  assert.deepEqual(as(b, "status").rows, []); // no department chosen: own requests only
  assert.deepEqual(as(o, "status").rows.map(r => [r.title, r.person]), [["가상 전구 교체", "가명 하나"], ["가상 의자 수리", "가명 둘"]]);
  // A request belongs to the account, whatever the page says.
  const ask = { id: "ask-00000001", title: "=1+1", by: "x", person: "남의 이름", dept: "남의 부서" };
  assert.equal(as(a, "ask", { ask }).mine.length, 1);
  assert.equal(as(a, "ask", { ask }).mine.length, 1, "sent twice, kept once");
  assert.equal(code(as(b, "ask", { ask })), "bad"); // another person's request number
  assert.deepEqual([as(b, "asked").mine, as(b, "status").mine], [[], []]);
  assert.deepEqual(as(o, "status").asks.map(x => [x.title, x.person, x.dept]), [["=1+1", "직원 가", "가상 1부서"]]);
  assert.deepEqual(["", "  "].map(title => code(as(a, "ask", { ask: { id: "ask-00000002", title } }))), ["bad", "bad"]);
  assert.equal(w.books[REQUESTS][w.month].length, 4, "the shared sheet is not written to unless the owner turned it on");
  // One permission taken away: gone with the next request, while signed in.
  w.edit("직원 가", { can: ["request"] });
  assert.deepEqual([code(as(a, "status")), code(as(a, "planRead")), code(as(a, "planSave")), code(as(a, "asked"))], ["denied", "denied", "denied", "ok"]);
  assert.deepEqual(as(a, "me").me.can, ["request"]);
  // No action hands out anybody's journal or calls, not even to the owner.
  assert.ok(!/journal|call|record/i.test(Object.keys(o).concat(Object.keys(as(o, "status"))).join()));
  // Only the owner makes administrators, and nobody but the owner touches another administrator or the owner.
  w.edit("직원 나", { role: "admin" });
  const list = as(b, "members").list, find = n => list.find(m => m.name === n);
  assert.equal(code(as(b, "me")), "ok");
  assert.ok(!("links" in as(b, "me")));
  assert.deepEqual([code(as(b, "settings")), code(as(b, "connect", {}))], ["denied", "denied"]);
  assert.equal(code(as(b, "member", { id: find("직원 가").id, member: { ...find("직원 가"), role: "admin" } })), "denied");
  assert.equal(code(as(b, "member", { id: find("관리자").id, member: { ...find("관리자"), on: false } })), "denied");
  assert.equal(code(as(b, "member", { id: find("관리자").id, member: { ...find("관리자"), name: "바꿈" } })), "denied");
  assert.equal(code(as(o, "member", { id: find("관리자").id, member: { ...find("관리자"), on: false } })), "denied");
  assert.equal(code(as(o, "member", { member: { email: "new@gmail.com", name: "직원  가", on: true } })), "bad"); // schedules know people by name
}
// Revocation, sign-out and time: every device at once, and an approval later does not bring old sign-ins back.
{
  const w = world().ready(), phone = w.login(w.people.a, { stay: true }).session, pc = w.login(w.people.a).session, me = s => code(w.post("me", { session: s }));
  assert.deepEqual([me(phone), me(pc)], ["ok", "ok"]);
  assert.ok(!JSON.stringify(w.props).includes(phone), "only the fingerprint of a session is kept");
  w.edit("직원 가", { on: false });
  assert.deepEqual([me(phone), me(pc)], ["login", "login"]);
  w.edit("직원 가", { on: true });
  assert.deepEqual([me(phone), me(pc)], ["login", "login"]);
  const one = w.login(w.people.a).session, two = w.login(w.people.a, { stay: true }).session;
  assert.equal(code(w.post("out", { session: one })), "ok");
  assert.deepEqual([me(one), me(two)], ["login", "ok"]);
  w.ahead += 13 * 3600e3; assert.equal(me(two), "ok");
  const short = w.login(w.people.a).session;
  w.ahead += 12 * 3600e3 + 1000; assert.equal(me(short), "login");
  w.ahead += 30 * DAY; assert.equal(me(two), "login");
  for (let i = 0; i < 14; i++) w.login(w.people.a, { stay: true });
  const id = w.owner = w.login(w.people.owner).session;
  assert.ok(id && Object.values(w.props).filter(v => v.includes(`"m":"${w.member("직원 가").id}"`)).length <= 10);
  // Another address for the member: the old account is out.
  const last = w.login(w.people.a).session;
  w.edit("직원 가", { email: "moved@gmail.com" });
  assert.equal(me(last), "login");
  assert.equal(code(w.login(w.people.a)), "no");
  assert.equal(code(w.login({ sub: "777", email: "moved@gmail.com" })), "ok");
  assert.equal(code(w.login({ sub: "778", email: "moved@gmail.com" })), "no"); // the address now belongs to somebody else
  assert.equal(code(w.login({ sub: "777", email: "renamed@gmail.com" })), "ok"); // the same account after changing its address
}
// A mailbox outside Google: an administrator confirms the first sign-in, and exactly that account.
{
  const w = world().ready(), p = { sub: "300", email: `c${mail}` };
  w.post("member", { session: w.owner, member: { email: p.email, name: "직원 다", on: true, can: ["request"], scope: [] } });
  assert.equal(code(w.login(p)), "wait");
  assert.equal(w.member("직원 다").wait, true);
  w.post("member", { session: w.owner, id: w.member("직원 다").id, confirm: true });
  assert.equal(code(w.login({ ...p, sub: "301" })), "wait"); // not the one that was confirmed
  assert.equal(code(w.login(p)), "ok");
  assert.equal(code(w.login({ ...p, sub: "301" })), "no");
  assert.equal(code(w.post("login", { token: w.token({ sub: "400", email: `d${mail}` }, { hd: "company.example" }) })), "no");
}
// The schedule: the same rules as its own app. Who wrote is the account; others' entries are refused by the server.
(async () => {
  const w = world().ready(), a = w.login(w.people.a).session, b = w.login(w.people.b).session;
  const op = { id: "op-000001", event: "ev-000001", act: "add", base: "", title: "가상 점검", kind: "check", start: "2026-12-31", end: "2026-12-31", who: "직원 가", state: "plan", by: "관리자", via: "voice" };
  const first = w.post("planSave", { session: a, op });
  assert.equal(first.ok, true);
  assert.deepEqual([first.all.ops[0].by, first.all.ops[0].via], ["직원 가", "app"]);
  assert.equal(w.post("planSave", { session: a, op }).all.ops.length, 1);
  const edit = { ...op, id: "op-000002", act: "edit", base: 1, title: "바꿈" };
  assert.equal(code(w.post("planSave", { session: b, op: edit })), "own");
  assert.equal(code(w.post("planSave", { session: b, op: { ...edit, act: "drop" } })), "own");
  assert.equal(w.books[PLANS]["기록"].length, 2);
  assert.equal(w.post("planSave", { session: w.owner, op: edit }).ok, true);
  assert.equal(code(w.post("planSave", { session: a, op: { ...edit, id: "op-000003" } })), "late");
  const all = w.post("planRead", { session: b });
  assert.equal(all.ops.length, 2);
  assert.equal(w.post("planRead", { session: b, stamp: all.stamp }).same, true);
  w.busy = true; assert.equal(code(w.post("planSave", { session: a, op: { ...op, id: "op-000009", event: "ev-000009" } })), "busy"); w.busy = false;
  // The owner changes a connection once: every device already signed in gets the new one, without doing anything.
  const next = "SYNTHETIC-PLANS-0000000002", link = id => `https://docs.google.com/spreadsheets/d/${id}/edit`;
  w.books[next] = { 기록: [w.books[PLANS]["기록"][0]] };
  assert.equal(w.post("connect", { session: w.owner, plan: link(next) }).plan, true);
  assert.equal(w.post("planRead", { session: b }).ops.length, 0);
  const kept = w.props.set;
  for (const [field, value] of [["plan", link("SYNTHETIC-NOT-SHARED-00001")], ["requests", "https://example.com"], ["requests", link(next)]]) assert.equal(code(w.post("connect", { session: w.owner, [field]: value })), "bad");
  assert.equal(code(w.post("connect", { session: w.owner, links: { ledger: "https://example.com/exec" } })), "bad");
  assert.equal(w.props.set, kept, "a wrong connection leaves the working one");
  assert.equal(code(w.post("connect", { session: w.owner, plan: "-" })), "ok");
  assert.equal(code(w.post("planRead", { session: b })), "setup");
  // An error of Google's says nothing about the sheet.
  delete w.books[REQUESTS];
  assert.ok(!JSON.stringify(w.post("status", { session: a })).includes("SYNTHETIC"));

  // Handing requests to the shared sheet, once turned on: one row each, also after a lost answer.
  const v = world().ready(), s = v.login(v.people.a).session, rows = () => v.books[REQUESTS][v.month], ask = (id, title) => v.post("ask", { session: s, ask: { id, title, place: "1층", urgent: true } });
  v.post("connect", { session: v.owner, forward: true });
  assert.equal(ask("ask-00000001", "가상 요청 하나").mine[0].sent, "완료");
  assert.deepEqual(rows().at(-1).slice(2, 6), ["가상 1부서", "직원 가", "가상 요청 하나", "1층"]);
  assert.equal(rows().at(-1)[0], ""); // the running number is left to the people who keep the sheet
  v.breakAppend = REQUESTS;
  assert.equal(ask("ask-00000002", "가상 요청 둘").mine.at(-1).sent, "쓰는 중");
  assert.equal(ask("ask-00000003", "가상 요청 셋").mine.map(m => m.sent).join(), "완료,완료,완료");
  assert.equal(rows().filter(r => r[4] === "가상 요청 둘").length, 1);
  assert.equal(rows().length, 7);
  // Many rows stay quick.
  for (let i = 0; i < 3000; i++) rows().push([String(i), "2026-12-01", "가상 1부서", "가명", `가상 ${i}`, "", "", "진행 중", ""]);
  const began = process.cpuUsage(); v.post("status", { session: v.owner });
  assert.ok(process.cpuUsage(began).user / 1000 < 1500);
  console.log("ok");
})().catch(error => { console.error(error); process.exit(1); });
