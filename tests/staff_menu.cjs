// The shared menu (#398): set once by the owner, there for every approved account, and never a way to what is the owner's alone.
// Made-up accounts, stand-ins for Google. Run by tests/test_staff_gate.py.
const assert = require("node:assert/strict");
const { world, REQUESTS, PLANS } = require("./staff_gate_world.cjs");
const LIST = "SYNTHETIC-EXTENSIONS-00001", sheet = id => `https://docs.google.com/spreadsheets/d/${id}/edit#gid=0`, FORM = "https://docs.google.com/forms/d/e/SYNTHETIC-FORM-01/viewform?usp=sharing";
const failed = [], check = (name, work) => { try { work(); } catch (error) { failed.push(`${name}: ${error.message}`); } };
function team() {
  const w = world().ready();
  w.books[LIST] = { 내선: [["가상 내선표"], ["부서", "내선", "담당", "비밀 메모"], ["가상 1부서", "1001", "가명 하나", "비밀 하나"], [], ["가상 2부서", "1002", "=1+1", "비밀 둘"]] };
  w.edit("직원 나", { dept: "가상 2부서" });
  w.a = w.login(w.people.a).session; w.b = w.login(w.people.b).session;
  w.mod = (mod, more = {}) => w.post("mod", { session: w.owner, mod: { name: "내선표", text: "가상 안내", kind: "table", url: sheet(LIST), cols: ["부서", "내선"], who: "all", on: true, ...mod }, ...more });
  w.menu = session => w.post("me", { session }).mods;
  return w;
}

check("one setting by the owner, and everybody has it from the next request on", () => {
  const w = team();
  assert.deepEqual([w.menu(w.a), w.menu(w.b)], [[], []]);
  assert.ok(w.mod({}).ok); assert.ok(w.mod({ name: "가상 양식", kind: "link", url: FORM }).ok);
  for (const s of [w.a, w.b, w.owner]) assert.deepEqual(w.menu(s).map(g => [g.name, g.kind, g.url]), [["내선표", "table", undefined], ["가상 양식", "link", FORM]]);
  const id = w.menu(w.a)[0].id, got = w.post("table", { session: w.a, id });
  assert.deepEqual([got.cols, got.rows, got.total], [["부서", "내선"], [["가상 1부서", "1001"], ["가상 2부서", "1002"]], 2]);
  w.books[LIST]["내선"].push(["가상 3부서", "1003", "", "비밀 셋"]);
  assert.equal(w.post("table", { session: w.b, id }).rows.length, 3, "the sheet as it is now");
  const rev = w.menu(w.a)[0].rev; assert.ok(w.mod({ cols: ["부서"] }, { id }).ok); // only the columns: an open screen has to notice
  assert.ok(w.menu(w.a)[0].rev > rev); assert.deepEqual(Object.keys(w.menu(w.a)[0]).sort(), ["id", "kind", "name", "rev", "text"]);
  assert.ok(w.mod({ name: "전화번호" }, { id }).ok); assert.equal(w.menu(w.b)[0].name, "전화번호");
  const again = w.login(w.people.b); assert.deepEqual(again.mods, w.menu(w.a), "a new device");
  assert.ok(w.post("mod", { session: w.owner, id, drop: true }).ok);
  assert.deepEqual(w.menu(w.a).map(g => g.name), ["가상 양식"]); assert.equal(w.post("table", { session: w.a, id }).code, "denied");
  assert.ok(w.books[LIST], "the sheet itself stays");
});
check("only the named columns leave the sheet, and nothing when one of them is gone", () => {
  const w = team(); w.mod({});
  const id = w.menu(w.a)[0].id, seen = () => JSON.stringify([w.post("me", { session: w.a }), w.post("table", { session: w.a, id })]);
  for (const secret of ["비밀", "가명", LIST, "담당"]) assert.ok(!seen().includes(secret), secret);
  w.books[LIST]["내선"][1] = ["부서", "비밀 메모", "내선", "담당"]; // moved: found by name
  assert.deepEqual(w.post("table", { session: w.a, id }).cols, ["부서", "내선"]);
  for (const head of [["부서", "번호", "담당"], ["부서", "내선", "내선"]]) {
    w.books[LIST]["내선"][1] = head;
    const got = w.post("table", { session: w.a, id });
    assert.deepEqual([got.code, got.rows], ["setup", undefined], head.join());
  }
  delete w.books[LIST]; // no longer readable
  const gone = w.post("table", { session: w.a, id }); assert.equal(gone.code, "setup"); assert.ok(!JSON.stringify(gone).includes(LIST));
});
check("departments, hidden ones and people who are not approved", () => {
  const w = team();
  w.mod({ who: ["가상 2부서"] }); w.mod({ name: "숨긴 메뉴", on: false });
  const [id, hidden] = w.post("mods", { session: w.owner }).list.map(g => g.id), may = (s, x = id) => w.post("table", { session: s, id: x }).code ?? "ok";
  assert.deepEqual([w.menu(w.a), w.menu(w.b).length, w.menu(w.owner).length], [[], 1, 1]);
  assert.deepEqual([may(w.a), may(w.b), may(w.owner), may(w.b, hidden), may(w.b, "no-such"), may("nobody")], ["denied", "ok", "ok", "denied", "denied", "login"]);
  w.edit("직원 나", { dept: "가상 1부서" }); assert.equal(may(w.b), "denied", "from the next request on");
  w.edit("직원 나", { dept: "가상 2부서", on: false }); assert.equal(may(w.b), "login");
  w.ahead = 13 * 3600e3; assert.equal(may(w.owner), "login", "the sign-in has run out");
});
check("what is the owner's alone cannot get in, in any spelling, before or after", () => {
  const w = team(), link = url => w.mod({ name: "가상", kind: "link", url }).code ?? "ok";
  for (const url of ["https://script.google.com/macros/s/SYNTHETIC-DAYS/exec", "https://script.google.com/macros/u/0/s/SYNTHETIC-DAYS/exec?d=2027-01-02", "https://script.google.com/a/macros/example.com/s/SYNTHETIC-LEDGER/exec#x", sheet(REQUESTS), sheet(PLANS), `https://docs.google.com/spreadsheets/u/1/d/${REQUESTS}/view`,
    "https://claude.ai/artifact/SYNTHETIC-BOARD", "https://claude.ai/artifact/SYNTHETIC-OTHER", "http://docs.google.com/document/d/SYNTHETIC-DOC-1/edit", "https://docs.google.com.example/d/SYNTHETIC-DOC-1", "https://user@docs.google.com/d/SYNTHETIC-DOC-1", "javascript:alert(1)", "https://example.com/", "https://hansom81-art.github.io/other/", ""])
    assert.equal(link(url), "bad", url);
  for (const id of [REQUESTS, PLANS]) assert.equal(w.mod({ url: sheet(id), cols: ["요청내용"] }).code, "bad", "its own rules would be passed by");
  assert.deepEqual(w.menu(w.a), []);
  const later = "https://script.google.com/macros/s/SYNTHETIC-LATER/exec"; assert.equal(link(later), "ok");
  const done = w.post("connect", { session: w.owner, links: { days: later } }); assert.equal(done.code, "bad");
  assert.ok(w.post("settings", { session: w.owner }).links.days.includes("SYNTHETIC-DAYS"), "what was set stays");
  for (const s of [w.a, w.b]) assert.ok(!/SYNTHETIC-(?:DAYS|LEDGER|BOARD)/.test(JSON.stringify([w.post("me", { session: s }), w.post("status", { session: s })])));
});
check("only the owner sets it, nothing but the gate's own book is written, and wrong entries say what is wrong", () => {
  const w = team(); w.edit("직원 가", { role: "admin" }); w.writes.length = 0;
  for (const s of [w.a, w.b]) for (const act of ["mods", "mod"]) assert.equal(w.post(act, { session: s, mod: { name: "가상", kind: "link", url: FORM, who: "all", on: true } }).code, "denied");
  for (const [change, field] of [[{ name: " " }, "name"], [{ url: "https://docs.google.com/document/d/SYNTHETIC-DOC-1/edit" }, "url"], [{ url: sheet("SYNTHETIC-UNKNOWN-0000001") }, "url"], [{ cols: [] }, "cols"], [{ cols: ["부서", "없는 열"] }, "cols"], [{ tab: "없는 탭" }, "tab"], [{ who: [] }, "who"], [{ who: null }, "who"]])
    assert.deepEqual([w.mod(change).code, w.mod(change).field], ["bad", field], JSON.stringify(change));
  w.mod({}); assert.equal(w.mod({ name: " 내선 표" }).field, "name", "the same name");
  const kept = w.post("mods", { session: w.owner }).list[0]; assert.ok(w.mod({ url: "" }, { id: kept.id }).ok, "the sheet stays when no new address is given");
  for (let i = 1; i < 30; i++) assert.ok(w.mod({ name: `가상 ${i}`, kind: "link", url: FORM }).ok, String(i));
  assert.equal(w.mod({ name: "가상 30" }).code, "bad");
  assert.deepEqual([...new Set(w.writes)], ["BOOK"]);
  assert.match(w.books.BOOK["관리 이력"].map(r => r.join()).join("\n"), /내선표,공용 메뉴 추가, 표: 부서·내선, 보임, 모든 직원/);
});
check("owner stops it while a change waits: nothing is written", () => {
  const w = team(); w.waiting = () => { delete w.props.access; };
  assert.equal(w.mod({}).code, "closed"); assert.ok(!Object.keys(w.props).some(k => k.startsWith("g.")));
});
if (failed.length) { console.error(failed.join("\n")); process.exit(1); }
console.log("ok");
