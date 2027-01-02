// Runs the built Code.gs of the staff gate against stand-ins for Google. Tokens are signed with a real RSA key made here. Every account is made up.
const crypto = require("node:crypto"), vm = require("node:vm"), { execFileSync } = require("node:child_process");
const ROOT = require("node:path").join(__dirname, "..");
const OWNER = "owner@gmail.com", CLIENT = "synthetic-client.apps.googleusercontent.com", GATE = "SYNTHETIC-GATE-0123456789";
const REQUESTS = "SYNTHETIC-REQUESTS-000001", PLANS = "SYNTHETIC-PLANS-0000000001";
const signed = b => [...b].map(x => (x << 24) >> 24), url = v => Buffer.from(typeof v === "string" ? v : JSON.stringify(v)).toString("base64url");
/** The staff screen's own address, made up. The one in the repository stays empty until it is approved. */
const HOME = "https://staff.example";
let source;

/** home null: nothing entered by the owner. given: what setup.js puts into the owner's copy of the code. account: whose account runs the script. */
function world(home = HOME, { given, account = OWNER } = {}) {
  source ??= execFileSync("python3", ["-c", "import sys; sys.path.insert(0, 'prototypes/staff-gate'); import build; sys.stdout.buffer.write(build.code().encode())"], { cwd: ROOT, maxBuffer: 1e8 }).toString();
  const pair = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 }), bad = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const w = { props: {}, cache: new Map(), books: {}, ahead: 0, fetched: 0, reads: [], writes: [], busy: false, active: "", identity: null, breakAppend: null, calls: [] };
  const now = () => Date.now() + w.ahead;
  class Clock extends Date { constructor(...a) { if (a.length) super(...a); else super(now()); } static now() { return now(); } }
  const book = id => { if (!w.books[id]) throw new Error(`The caller does not have permission: ${id}`); return w.books[id]; };
  const name = range => /^'((?:[^']|'')+)'/.exec(range)[1].replace(/''/g, "'"), copy = rows => rows.map(r => [...r]);
  const output = text => { const o = { text, setMimeType: () => o }; return o; };
  const context = { console: { log() {} }, Date: Clock, JSON,
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => w.props[k] ?? null, setProperty: (k, v) => { w.props[k] = String(v); }, deleteProperty: k => { delete w.props[k]; }, getProperties: () => ({ ...w.props }) }) },
    CacheService: { getScriptCache: () => ({ get: k => { const c = w.cache.get(k); return c && c.until > now() ? c.v : null; }, put: (k, v, s) => w.cache.set(k, { v, until: now() + s * 1000 }) }) },
    LockService: { getScriptLock: () => ({ tryLock: () => { const f = w.waiting; w.waiting = null; if (f) f(); return !w.busy; }, releaseLock() {} }) },
    Session: { getActiveUser: () => ({ getEmail: () => w.active }), getEffectiveUser: () => ({ getEmail: () => account }) },
    ScriptApp: { getService: () => ({ getUrl: () => `https://script.google.com/macros/s/${GATE}/exec` }), getIdentityToken: () => w.identity },
    ContentService: { MimeType: { JSON: 1, TEXT: 2 }, createTextOutput: output },
    UrlFetchApp: { fetch: url => { w.asked = [...(w.asked ?? []), url]; w.fetched++; return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ keys: [{ ...pair.publicKey.export({ format: "jwk" }), kid: "k1", alg: "RS256" }] }) }; } },
    Utilities: { DigestAlgorithm: { SHA_256: 1 }, Charset: { UTF_8: 1 }, getUuid: () => crypto.randomUUID(), computeDigest: (_, t) => signed(crypto.createHash("sha256").update(t).digest()),
      computeHmacSha256Signature: (t, k) => signed(crypto.createHmac("sha256", k).update(t).digest()), base64EncodeWebSafe: b => Buffer.from(b.map(x => x & 255)).toString("base64").replace(/\+/g, "-").replace(/\//g, "_"),
      base64DecodeWebSafe: t => signed(Buffer.from(t, "base64url")), newBlob: b => ({ getDataAsString: () => Buffer.from(b.map(x => x & 255)).toString() }) },
    Sheets: { Spreadsheets: {
      create: body => { const id = w.books.BOOK ? "SAMPLE-BOOK" : "BOOK"; w.books[id] = Object.fromEntries(body.sheets.map(s => [s.properties.title, []])); return { spreadsheetId: id }; }, batchUpdate: ({ requests }, id) => { for (const r of requests) if (r.addSheet) { if (book(id)[r.addSheet.properties.title]) throw new Error("already exists"); book(id)[r.addSheet.properties.title] = []; } },
      get: id => ({ sheets: Object.keys(book(id)).map((title, i) => ({ properties: { sheetId: i, title, gridProperties: {} } })) }),
      Values: {
        batchGet: (id, { ranges }) => { w.reads.push(id); return { valueRanges: ranges.map(r => ({ values: copy(book(id)[name(r)]) })) }; },
        batchUpdate: ({ data }, id) => { w.writes.push(id); for (const d of data) { const at = /!K(\d+)$/.exec(d.range); if (at) book(id)[name(d.range)][at[1] - 1][10] = d.values[0][0]; else book(id)[name(d.range)] = copy(d.values); } },
        append: ({ values }, id, range, how) => {
          if (how.valueInputOption !== "RAW") throw new Error("not RAW");
          w.writes.push(id);
          book(id)[name(range)].push(...copy(values));
          if (w.breakAppend === id) { w.breakAppend = null; throw new Error("answer lost"); }
        } } } } };
  vm.createContext(context);
  vm.runInContext(given ? source.replace("const GIVEN = {};", `const GIVEN = ${JSON.stringify(given)};`) : source, context);
  if (home !== null && !given) w.props.home = home;
  const byHand = name => () => { w.active = account; try { return context[name](); } finally { w.active = ""; } };
  w.setup = byHand("setup"); w.openGate = byHand("openGate"); w.sample = byHand("sample");
  w.asVisitor = name => context[name]();
  w.setupAsVisitor = () => context.setup();
  w.halt = () => { w.active = OWNER; try { return context.halt(); } finally { w.active = ""; } };
  w.haltAsVisitor = () => context.halt();
  w.front = () => context.doGet().text;
  w.raw = body => { w.calls.push(body); return context.doPost({ postData: { contents: body } }).text; };
  w.post = (what, more = {}) => JSON.parse(w.raw(JSON.stringify({ do: what, from: home, ...more })));
  /** What Google's button hands to the page. `change` makes a wrong one. */
  w.token = (account, change = {}, how = {}) => {
    const at = Math.floor(now() / 1000), head = url({ alg: "RS256", kid: "k1", typ: "JWT", ...how.head });
    const body = url({ iss: "https://accounts.google.com", aud: CLIENT, sub: account.sub, email: account.email, email_verified: true, iat: at, exp: at + 3600, nonce: change.nonce ?? w.post("hello").nonce, ...change });
    return `${head}.${how.body ? url({ ...JSON.parse(Buffer.from(body, "base64url")), ...how.body }) : body}.${crypto.sign("sha256", Buffer.from(`${head}.${body}`), (how.forged ? bad : pair).privateKey).toString("base64url")}`;
  };
  w.login = (account, more = {}) => w.post("login", { token: w.token(account), ...more });
  /** Owner, two staff, and somebody who is not approved. */
  w.people = { owner: { sub: "100", email: OWNER }, a: { sub: "201", email: "staff-a@gmail.com" }, b: { sub: "202", email: "staff-b@gmail.com" }, stranger: { sub: "999", email: "stranger@gmail.com" } };
  w.ready = () => {
    w.setup(); w.props.clientId = CLIENT; w.props.access = "모든 사용자";
    const month = new Date(now() + 9 * 3600e3), tab = `${month.getUTCFullYear() % 100}년 ${month.getUTCMonth() + 1}월`;
    w.month = tab;
    w.books[REQUESTS] = { [tab]: [["요청 대장"], ["번호", "요청일", "요청부서", "요청자", "요청내용", "위치", "상세내용", "진행상태", "내선"],
      ["1", "2026-12-28", "가상 1부서", "가명 하나", "가상 전구 교체", "3층", "비밀 상세 하나", "진행 중", "0001"], ["2", "2026-12-29", "가상 2부서", "가명 둘", "가상 의자 수리", "2층", "비밀 상세 둘", "완료", "0002"]] };
    w.books[PLANS] = { 기록: [["기록 ID", "일정 ID", "동작", "기록 시각", "등록자", "경로", "기준 판", "제목", "분류", "시작", "종료", "담당", "장소", "내용", "상태", "연결 안건"]] };
    const owner = w.login(w.people.owner).session;
    const add = (email, name, more) => w.post("member", { session: owner, member: { email, name, dept: "가상 1부서", role: "member", on: true, can: ["request", "status", "plan", "journal"], scope: [], ...more } });
    add(w.people.a.email, "직원 가", { scope: ["가상 1부서"] }); add(w.people.b.email, "직원 나");
    w.post("connect", { session: owner, requests: `https://docs.google.com/spreadsheets/d/${REQUESTS}/edit`, plan: `https://docs.google.com/spreadsheets/d/${PLANS}/edit`, links: { ledger: "https://script.google.com/macros/s/SYNTHETIC-LEDGER/exec", dashboard: "https://claude.ai/artifact/SYNTHETIC-BOARD", days: "https://script.google.com/macros/s/SYNTHETIC-DAYS/exec" } });
    w.owner = owner;
    return w;
  };
  w.member = nameOf => w.post("members", { session: w.owner }).list.find(m => m.name === nameOf);
  w.edit = (nameOf, change) => { const m = w.member(nameOf); return w.post("member", { session: w.owner, id: m.id, member: { ...m, ...change } }); };
  return w;
}
module.exports = { world, HOME, OWNER, CLIENT, GATE, REQUESTS, PLANS };
