// The one door for staff (docs/staff-login.md). Runs in the owner's account, so staff need no access to any sheet.
// Anyone can reach the address. Every request is therefore checked here: who, whether still approved, what for, whose.
// Names ending in _ cannot be called from outside. What people see is never decided on the screen.
// Closed until the owner has given it the screen's own address (`home`) and opened it (`access`). What setup.js was told is in GIVEN, in the owner's private copy only.
const GIVEN = {};
const ANYONE = "모든 사용자", CLOSED = "직원 로그인이 아직 열리지 않았거나 잠시 멈췄습니다. 관리자에게 알려 주세요.";
const ASK = "업무 요청", LOGBOOK = "관리 이력", TIES = "일정 계정", SCREEN = "화면 ";
const ASK_COLUMNS = ["요청 ID", "시각", "계정 번호", "요청자", "부서", "제목", "위치", "상세", "희망일", "긴급", "원본 등록"];
const CANS = { request: "업무 요청", status: "업무현황", plan: "공동 일정", journal: "내 일지" };
/** The owner's own addresses. Given to the owner's account only, never to another administrator or to staff. */
const LINKS = { ledger: /^https:\/\/script\.google\.com\/[\w./-]+\/exec$/, plan: /^https:\/\/script\.google\.com\/[\w./-]+\/exec$/, days: /^https:\/\/script\.google\.com\/[\w./-]+\/exec$/,
  dashboard: /^https:\/\/claude\.ai\/[\w/-]*artifacts?\/[\w-]{8,}\/?$/, sheet: /^https:\/\/docs\.google\.com\/[\w./-]*spreadsheets\/[\w./-]+$/ };
const NO = "승인되지 않은 계정입니다. 관리자에게 승인을 요청해 주세요.", AGAIN = "로그인이 끝났습니다. 다시 로그인해 주세요.";
const props_ = () => PropertiesService.getScriptProperties();
const get_ = (name, other) => JSON.parse(props_().getProperty(name) || "null") || other;
const put_ = (name, value) => props_().setProperty(name, JSON.stringify(value));
/** An answer for the person, in plain words. Any other error is reported without its text, which could name a sheet. */
function stop_(code, why, field) { throw Object.assign(new Error(why), { told: { ok: false, code, why, field } }); }
const mine_ = (table, name) => Object.prototype.hasOwnProperty.call(table, name);
const line_ = (value, max) => String(value === undefined || value === null ? "" : value).trim().slice(0, max);
/** The one address the screen may run at. Empty: nobody gets an answer. */
const home_ = () => (props_().getProperty("home") || "").trim();
const open_ = () => { if (props_().getProperty("access") !== ANYONE) stop_("closed", CLOSED); };
function locked_(work) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) stop_("busy", "다른 사람이 저장하는 중입니다. 잠시 뒤 다시 눌러 주세요.");
  try { open_(); return work(); } finally { lock.releaseLock(); }
}

// ---- Members. One property each: Google allows 9 KB in one and 500 KB in all. ----
const members_ = () => Object.entries(props_().getProperties()).filter(([k]) => k.startsWith("m.")).map(([, v]) => JSON.parse(v)).sort((a, b) => a.made - b.made);
const keep_ = m => put_(`m.${m.id}`, m);
/**
 * The number that owns things: never a name or an address. One number belongs to one Google account (sub) for good.
 * Another address for a member means another account, so the number changes and nothing is inherited.
 */
const acct_ = m => m.acct || m.id;
const ownerMail_ = () => Session.getEffectiveUser().getEmail().toLowerCase();

/** Run in the editor by the owner. Running it again changes nothing, except that it confirms the owner's own first sign-in. */
function setup() {
  if (Session.getActiveUser().getEmail().toLowerCase() !== ownerMail_()) throw new Error("소유자가 편집기에서만 실행할 수 있습니다.");
  const home = GIVEN.home || home_(), store = props_();
  if (!here(home, home)) throw new Error("직원 화면의 전용 주소가 없습니다. 준비 화면에서 조직 이름을 적고 코드를 다시 복사해 주세요. 아무것도 만들지 않았습니다.");
  for (const k of ["home", "owner", "clientId"]) if (GIVEN[k]) store.setProperty(k, GIVEN[k]);
  if (!store.getProperty("key")) store.setProperty("key", secret_() + secret_());
  if (!store.getProperty("book")) {
    const text = { userEnteredFormat: { numberFormat: { type: "TEXT" } } };
    const id = Sheets.Spreadsheets.create({ properties: { title: "AB 웍스 직원 요청 (비공개)", timeZone: "Asia/Seoul", locale: "ko_KR" }, sheets: [ASK, LOGBOOK].map((title, sheetId) => (
      { properties: { sheetId, title, gridProperties: { rowCount: 1000, columnCount: 12, frozenRowCount: 1 } } })) }).spreadsheetId;
    Sheets.Spreadsheets.batchUpdate({ requests: [0, 1].map(sheetId => ({ repeatCell: { range: { sheetId }, cell: text, fields: "userEnteredFormat.numberFormat" } })) }, id);
    Sheets.Spreadsheets.Values.batchUpdate({ valueInputOption: "RAW", data: [{ range: `'${ASK}'!A1`, values: [ASK_COLUMNS] }, { range: `'${LOGBOOK}'!A1`, values: [["시각", "한 사람", "대상", "내용"]] }] }, id);
    store.setProperty("book", id); // last: a setup that stopped half way is not used
  }
  // The server may stand in an account of its own, which can open nothing else. Then `owner` names the person's own account (#402), and only this editor can say so.
  const person = (store.getProperty("owner") || ownerMail_()).trim().toLowerCase(), apart = person !== ownerMail_();
  if (members_().some(m => !m.owner && m.email === person)) throw new Error("소유자로 적은 계정이 이미 직원으로 등록되어 있습니다.");
  let owner = members_().find(m => m.owner);
  if (owner && owner.email !== person) {
    const { sub, seen, wait, ready, ...rest } = owner;
    owner = { ...rest, email: person, turn: (owner.turn || 0) + 1, acct: secret_().slice(0, 12), ...(sub ? { was: { ...(owner.was || {}), [sub]: acct_(owner) } } : {}) };
  }
  if (!owner) owner = { id: secret_().slice(0, 12), owner: true, email: person, name: "관리자", dept: "", role: "admin", on: true, can: Object.keys(CANS), scope: "all", made: Date.now() };
  if (!owner.sub) {
    // The owner is the account that runs this editor, by Google's own word. Nobody becomes an administrator by signing in first.
    let own = null;
    if (!apart) try { own = json_(ScriptApp.getIdentityToken().split(".")[1]).sub; } catch (error) { /* not offered here: the owner's sign-in is confirmed below */ }
    if (own || owner.wait) owner.sub = own || owner.wait;
    delete owner.wait;
  }
  keep_(owner);
  const text = store.getProperty("clientId") ? "준비했습니다. 웹 앱으로 배포한 뒤 함수 openGate를 실행하면 열립니다." : "시트와 관리자를 준비했습니다. 스크립트 속성 clientId에 Google 로그인 클라이언트 ID를 넣어 주세요.";
  console.log(text);
  return text;
}

/** Run in the editor by the owner, after setup and the deployment: from now on the server answers. */
function openGate() {
  if (Session.getActiveUser().getEmail().toLowerCase() !== ownerMail_()) throw new Error("소유자가 편집기에서만 실행할 수 있습니다.");
  const store = props_(), home = home_();
  if (!here(home, home) || !store.getProperty("key") || !store.getProperty("clientId") || !members_().some(m => m.owner)) throw new Error("먼저 함수 setup을 실행해 주세요. 열지 않았습니다.");
  store.setProperty("access", ANYONE);
  const text = "열었습니다. 배포한 웹 앱 주소를 새 탭에서 열면 시작 주소가 나옵니다. 멈출 때는 함수 halt를 실행합니다.";
  console.log(text);
  return text;
}

/** Run in the editor by the owner for the first try: a made-up request sheet, connected only where none is connected yet. */
function sample() {
  if (Session.getActiveUser().getEmail().toLowerCase() !== ownerMail_()) throw new Error("소유자가 편집기에서만 실행할 수 있습니다.");
  if (!props_().getProperty("key")) throw new Error("먼저 함수 setup을 실행해 주세요.");
  if (get_("set", {}).requests) throw new Error("업무 협조 시트가 이미 연결되어 있습니다. 아무것도 바꾸지 않았습니다.");
  const now = monthAt(Date.now()), months = [now, now - 1].map(n => `${Math.floor((n - 1) / 12)}년 ${((n - 1) % 12) + 1}월`), day = back => korea_(new Date(Date.now() - back * 864e5).toISOString());
  const head = ["No.", "신청날짜", "신청부서", "신청자", "신청내용", "카테고리", "처리여부", "비고"];
  const rows = [[[1, 0, "시험 1부서", "[시험] 전구 교체", "시설", "신청중"], [2, 0, "시험 2부서", "[시험] 프린터 점검", "전산", "진행"]], [[1, 20, "시험 1부서", "[시험] 의자 수리", "시설", "완료"], [2, 25, "시험 3부서", "[시험] 용지 구매", "구매", "신청중"]]];
  const id = Sheets.Spreadsheets.create({ properties: { title: "AB 웍스 시험 대장 (지어낸 자료)", timeZone: "Asia/Seoul", locale: "ko_KR" }, sheets: months.map((title, sheetId) => ({ properties: { sheetId, title } })) }).spreadsheetId;
  Sheets.Spreadsheets.Values.batchUpdate({ valueInputOption: "RAW", data: months.map((title, i) => ({ range: `'${title}'!A1`, values: [head, ...rows[i].map(([no, back, dept, text, kind, state]) => [String(no), day(back), dept, "가명", text, kind, state, "직원에게 보이면 안 되는 칸"])] })) }, id);
  locked_(() => put_("set", { ...get_("set", {}), requests: id }));
  const text = "지어낸 자료로 시험 대장을 만들어 연결했습니다. 실제 시트로 바꿀 때는 직원 화면의 ‘관리’에서 주소를 넣습니다.";
  console.log(text);
  return text;
}

/** Run in the editor by the owner to stop everything at once: nobody gets an answer any more and every device is signed out. No data is touched. */
function halt() {
  if (Session.getActiveUser().getEmail().toLowerCase() !== ownerMail_()) throw new Error("소유자가 편집기에서만 실행할 수 있습니다.");
  const store = props_(), lock = LockService.getScriptLock();
  store.deleteProperty("access"); // first: this alone closes the door, also for those waiting for the lock
  const held = lock.tryLock(15000);
  try { Object.keys(store.getProperties()).filter(k => k.startsWith("s.")).forEach(k => store.deleteProperty(k)); } finally { if (held) lock.releaseLock(); }
  const text = `멈췄습니다. 모든 기기에서 로그아웃했습니다. 자료와 계정은 그대로입니다. 다시 열려면 함수 openGate를 실행해 주세요.`;
  console.log(text);
  return text;
}

/**
 * The start address and nothing else. The part after # is never sent to the server that holds the app.
 * Plain text on purpose: a page made with HtmlService would let any visitor call this script's functions, in the owner's name, through google.script.run.
 */
function doGet() {
  const home = home_();
  if (!here(home, home) || props_().getProperty("access") !== ANYONE) return ContentService.createTextOutput(CLOSED).setMimeType(ContentService.MimeType.TEXT);
  const id = (/\/s\/([\w-]+)\/exec$/.exec(ScriptApp.getService().getUrl() || "") || [])[1];
  return ContentService.createTextOutput(`AB WORKSPACE 직원 로그인\n\n모든 기기에서 쓰는 시작 주소:\n${home}/staff/${id ? `#${id}` : ""}\n`).setMimeType(ContentService.MimeType.TEXT);
}

/** What can be asked, by whom and for which permission. A name that is not here does nothing. */
const ACTS = {
  hello: { open: true, run: hello_ }, login: { open: true, run: login_ },
  me: { run: who => view_(who) }, out: { run: out_ },
  status: { can: "status", run: status_ }, board: { can: "status", run: board_ }, asked: { can: "request", run: who => ({ mine: asks_().filter(a => a.by === acct_(who)).map(show_) }) }, ask: { can: "request", run: ask_ },
  planRead: { can: "plan", run: planRead_ }, planSave: { can: "plan", run: planSave_ }, planTie: { admin: true, run: planTie_ },
  members: { admin: true, run: () => ({ list: members_().map(card_), cans: CANS }) }, member: { admin: true, run: member_ },
  settings: { owner: true, run: settings_ }, connect: { owner: true, run: connect_ },
  table: { run: table_ }, page: { run: page_ }, mods: { owner: true, run: () => ({ list: mods_() }) }, mod: { owner: true, run: mod_ },
};
function doPost(e) {
  let out;
  try {
    const sent = JSON.parse(e.postData.contents);
    // `from` is what the page says, so it proves nothing: it turns away a page on a wrong address. Google itself holds the sign-in to the addresses of the client.
    if (!sent || !here(sent.from, home_())) stop_("closed", CLOSED);
    open_();
    const act = typeof sent.do === "string" && mine_(ACTS, sent.do) ? ACTS[sent.do] : null;
    if (!act) stop_("bad", "알 수 없는 요청입니다.");
    out = { ok: true, ...(act.open ? act.run(sent) : act.run(allowed_(sent, act), sent)) };
  } catch (error) { out = (error && error.told) || { ok: false, code: "error", why: "처리하지 못했습니다. 잠시 뒤 다시 해 주세요." }; }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}
/** The member behind a request, read again each time: a permission taken away is gone with the next request. */
function allowed_(sent, act) {
  const name = `s.${web_(sha_(String(sent.session)))}`, found = get_(name), now = Date.now();
  const m = found && found.until > now ? get_(`m.${found.m}`) : null;
  if (!m || !m.on || found.turn !== (m.turn || 0)) stop_("login", AGAIN);
  if ((act.owner && !m.owner) || (act.admin && m.role !== "admin") || (act.can && !can_(m, act.can))) stop_("denied", "이 기능의 권한이 없습니다.");
  return Object.assign(m, { session: name });
}
const can_ = (m, what) => m.role === "admin" || m.can.includes(what);

// ---- Signing in and out ----
function hello_() {
  const clientId = props_().getProperty("clientId");
  if (!clientId || !props_().getProperty("key")) stop_("setup", "아직 준비되지 않았습니다. 관리자에게 알려 주세요.");
  return { clientId, nonce: nonce_() };
}
function login_(sent) {
  const who = verify_(sent.token);
  if (!who) stop_("login", "Google 로그인을 확인하지 못했습니다. 다시 로그인해 주세요.");
  return locked_(() => {
    if (props_().getProperty(who.used)) stop_("login", "이미 쓴 로그인입니다. 다시 로그인해 주세요.");
    const all = members_();
    let m = all.find(x => x.sub === who.sub);
    if (!m) {
      m = all.find(x => !x.sub && x.email === who.email);
      if (!m || !m.on) stop_("no", NO);
      // An address outside Google may have changed hands since Google checked it, so an administrator confirms the first sign-in.
      if (!who.sure && m.ready !== who.sub) {
        if (m.wait !== who.sub) keep_({ ...m, wait: who.sub });
        stop_("wait", m.owner ? "관리자 본인 확인이 필요합니다. Apps Script 편집기에서 setup을 한 번 더 실행한 뒤 다시 로그인해 주세요." : "처음 로그인했습니다. 관리자가 본인 확인을 누르면 쓸 수 있습니다.");
      }
      m.sub = who.sub;
      if (m.was && mine_(m.was, who.sub)) m.acct = m.was[who.sub]; // the same Google account is back: its own number again
      delete m.wait; delete m.ready;
      keep_(m);
    }
    if (!m.on) stop_("no", NO);
    // The same account under a new address: shown, and needed to recognise its own Drive. What was approved stays as it is.
    const seen = who.email === m.email ? undefined : who.email;
    if (m.seen !== seen) { m.seen = seen; keep_(m); }
    const now = Date.now(), store = props_(), open = Object.entries(store.getProperties()).filter(([k]) => k.startsWith("s.")).map(([k, v]) => ({ k, ...JSON.parse(v) }));
    const own = open.filter(s => s.m === m.id && s.until > now).sort((a, b) => b.until - a.until);
    open.filter(s => !(s.until > now)).concat(own.slice(9)).forEach(s => store.deleteProperty(s.k)); // ten devices at most
    Object.entries(store.getProperties()).filter(([k, v]) => k.startsWith("n.") && !(Number(v) > now)).forEach(([k]) => store.deleteProperty(k));
    store.setProperty(who.used, String(now + 3700e3)); // longer than the number itself is good for
    const session = secret_(); // only its fingerprint is kept
    put_(`s.${web_(sha_(session))}`, { m: m.id, turn: m.turn || 0, until: now + (sent.stay === true ? 30 * 864e5 : 12 * 3600e3) });
    return { session, ...view_(m) };
  });
}
function out_(who) { props_().deleteProperty(who.session); return {}; }
function view_(m) {
  const set = get_("set", {});
  return { me: { id: m.id, name: m.name, email: m.seen || m.email, role: m.role, owner: Boolean(m.owner), can: Object.keys(CANS).filter(c => can_(m, c)), board: boards_(m, set) }, mods: mods_().filter(g => sees_(m, g)).map(({ id, rev, name, text, kind, url, who, sheet }) => ({ id, rev, name, text, kind, ...(kind === "link" ? { url } : {}), ...(kind === "page" ? { live: Boolean(sheet) } : {}), ...(who === "own" ? { own: true } : {}) })), ...(m.owner ? { links: set.links || {} } : {}) };
}

// ---- Accounts ----
const card_ = m => ({ id: m.id, owner: Boolean(m.owner), email: m.email, name: m.name, dept: m.dept, role: m.role, on: m.on, can: m.can, scope: m.scope, joined: Boolean(m.sub), wait: Boolean(m.wait) });
const note_ = (who, target, text) => Sheets.Spreadsheets.Values.append({ values: [[new Date().toISOString(), who.name, target, text]] }, props_().getProperty("book"), `'${LOGBOOK}'!A1`, { valueInputOption: "RAW", insertDataOption: "INSERT_ROWS" });
function member_(first, sent) {
  return locked_(() => {
    const who = allowed_(sent, ACTS.member); // again: it may have been taken away while waiting for the others
    const all = members_(), old = sent.id ? all.find(m => m.id === sent.id) : null, given = sent.member || {};
    if (sent.id && !old) stop_("bad", "계정을 찾지 못했습니다. 목록을 새로 열어 주세요.");
    if (sent.confirm) {
      if (!old.wait) stop_("bad", "확인을 기다리는 로그인이 없습니다.");
      if (old.owner) stop_("denied", "관리자 본인 확인은 Apps Script 편집기에서만 합니다.");
      const { wait, ...rest } = old;
      keep_({ ...rest, ready: wait });
      note_(who, old.name, "첫 로그인 본인 확인");
      return { list: members_().map(card_) };
    }
    const next = { ...(old || { id: secret_().slice(0, 12), made: Date.now(), turn: 0 }), email: line_(given.email, 120).toLowerCase(), name: line_(given.name, 40), dept: line_(given.dept, 40),
      role: given.role === "admin" ? "admin" : "member", on: given.on === true, can: Object.keys(CANS).filter(c => (given.can || []).includes(c)),
      scope: given.scope === "all" ? "all" : Array.isArray(given.scope) ? given.scope.map(d => line_(d, 40)).filter(Boolean).slice(0, 20) : [] };
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(next.email)) stop_("bad", "Google 계정의 메일 주소를 확인해 주세요.", "email");
    if (!next.name) stop_("bad", "이름을 넣어 주세요.", "name");
    if (all.some(m => m.id !== next.id && m.email === next.email)) stop_("bad", "이미 등록된 계정입니다.", "email");
    if (all.some(m => m.id !== next.id && squeeze(m.name) === squeeze(next.name))) stop_("bad", "같은 이름이 있습니다. 일정의 담당을 구별할 수 있게 다르게 적어 주세요.", "name"); // for people to read: permissions never depend on it
    if (old && old.owner && (next.role !== "admin" || !next.on || next.email !== old.email)) stop_("denied", "소유자의 계정, 역할, 상태는 바꿀 수 없습니다.");
    if (!who.owner && (next.role === "admin") !== Boolean(old && old.role === "admin")) stop_("denied", "관리자 역할은 소유자만 바꿀 수 있습니다.");
    if (!who.owner && old && old.role === "admin" && old.id !== who.id) stop_("denied", "다른 관리자는 소유자만 고칠 수 있습니다.");
    if (old && old.email !== next.email) {
      if (old.sub) next.was = { ...(old.was || {}), [old.sub]: acct_(old) };
      next.acct = secret_().slice(0, 12);
      delete next.sub; delete next.seen; delete next.wait; delete next.ready;
    }
    // Stopped, or another account: every device signed in so far is out, also after a later approval.
    if (old && (!next.on || old.email !== next.email)) next.turn = (old.turn || 0) + 1;
    keep_(next);
    note_(who, next.name, [old ? "수정" : "등록", next.role === "admin" ? "관리자" : "직원", next.on ? "승인" : "정지", next.can.map(c => CANS[c]).join("·") || "권한 없음", next.scope === "all" ? "현황 전체" : `현황 ${next.scope.join("·") || "본인 요청만"}`].join(", "));
    return { list: members_().map(card_) };
  });
}

// ---- Connections. Set once by the owner; every device uses what is set here from its next request on. ----
const sheetId_ = text => (/\/spreadsheets\/(?:u\/\d+\/)?d\/([\w-]{20,})/.exec(String(text)) || [])[1];
function settings_() {
  const set = get_("set", {});
  return { requests: Boolean(set.requests), plan: Boolean(set.plan), forward: Boolean(set.forward), links: set.links || {} };
}
function connect_(first, sent) {
  return locked_(() => {
    const who = allowed_(sent, ACTS.connect), set = get_("set", {}), next = { ...set, forward: sent.forward === true, links: {} };
    for (const [field, name, test] of [["requests", "업무 협조 시트", id => source_(id)], ["plan", "공동 일정 시트", id => planRows_(id)]]) {
      const text = line_(sent[field], 400);
      if (text === "-") delete next[field];
      else if (text) {
        const id = sheetId_(text);
        if (!id) stop_("bad", `${name}의 주소를 확인해 주세요.`, field);
        try { test(id); } catch (error) { stop_("bad", `${name}을(를) 읽지 못했습니다. ${(error && error.told && error.told.why) || "본인 계정으로 열리는 시트인지 확인해 주세요."}`, field); }
        next[field] = id;
      }
    }
    for (const [k, shape] of Object.entries(LINKS)) {
      const text = line_((sent.links || {})[k], 400).split(/[?#]/)[0];
      if (text && !shape.test(text)) stop_("bad", "바로가기 주소를 확인해 주세요.", k);
      if (text) next.links[k] = text;
    }
    const own = owned_(next);
    if (mods_().some(g => own.has(where_(g.url || g.sheet)))) stop_("bad", "공용 메뉴에 이미 들어 있는 주소입니다. 개인 자료이면 공용 메뉴에서 먼저 지워 주세요.");
    if (next.requests && next.requests === next.plan) stop_("bad", "업무 협조 시트와 공동 일정 시트에 같은 주소를 넣었습니다.", "requests");
    if (next.forward && !next.requests) stop_("bad", "원본 시트에 함께 등록하려면 업무 협조 시트를 먼저 연결해 주세요.", "requests");
    put_("set", next);
    note_(who, "연동", "공통 연동 변경");
    return settings_();
  });
}

// ---- The shared menu (#398). The owner sets it once; every approved account has it from its next request on, on every device. One property each. ----
// page (#402): a screen made by Claude, kept in the gate's private sheet and shown without claude.ai. It gets the named columns of one sheet, or nothing, and cannot ask for more.
// link: opens where it is, and that service still decides who may see or change it. table: named columns of one sheet, read here and only read, so the sheet itself is shared with nobody.
const SHOWS = /^https:\/\/(?:(?:docs|drive|script|sites)\.google\.com|forms\.gle|hansom81-art\.github\.io\/AB-Management-Test)\/[^\s"'<>\\]+$/;
// rev grows with every change, so that an open table notices one that its name and text do not show.
const mods_ = () => Object.entries(props_().getProperties()).filter(([k]) => k.startsWith("g.")).map(([, v]) => JSON.parse(v)).sort((a, b) => a.made - b.made);
const sees_ = (m, g) => g.on && (g.who === "own" ? Boolean(m.owner) : m.role === "admin" || g.who === "all" || g.who.some(d => squash(d) === squash(m.dept)));
/** What an address leads to, however it is written: the number of the file or of the web app. */
const where_ = text => (/\/(?:d|s|folders)\/(?:e\/)?([\w-]{8,})/.exec(String(text)) || [, String(text)])[1];
/** What is the owner's alone, or has rules of its own here. It never goes into the shared menu, not even by mistake. */
const owned_ = set => new Set([...Object.values(set.links || {}).map(where_), set.requests, set.plan, props_().getProperty("book")].filter(Boolean));
function grid_(g, max) {
  const tabs = Sheets.Spreadsheets.get(g.sheet, { fields: "sheets.properties(sheetId,title,gridProperties)" }).sheets.map(s => s.properties).filter(t => t.gridProperties), tab = g.tab ? tabs.find(t => t.title === g.tab) : tabs[0];
  if (!tab) stop_("bad", "시트에서 그 이름의 탭을 찾지 못했습니다.", "tab");
  const values = Sheets.Spreadsheets.Values.batchGet(g.sheet, { ranges: [`'${tab.title.replace(/'/g, "''")}'`] }).valueRanges[0].values || [];
  // Every named column has to be there. Otherwise nothing is shown, rather than the wrong one.
  const head = values.slice(0, 20).findIndex(row => g.cols.every(c => row.filter(v => squash(v) === squash(c)).length === 1));
  if (head < 0) stop_("bad", "시트에서 정한 열을 모두 찾지 못했습니다. 열 이름이 바뀌었거나 같은 이름이 둘인지 확인해 주세요.", "cols");
  const at = g.cols.map(c => values[head].findIndex(v => squash(v) === squash(c))), rows = values.slice(head + 1).map(r => at.map(i => line_(r[i], 300))).filter(r => r.some(Boolean));
  return { cols: g.cols, rows: rows.slice(0, max), total: rows.length, now: Date.now() };
}
/** A page is kept in pieces, in a tab of its own: one cell holds 50,000 letters at most. */
function keepPage_(id, html, before) {
  const book = props_().getProperty("book"), title = SCREEN + id, parts = [];
  for (let at = 0; at < html.length;) { let to = Math.min(at + 40000, html.length); if (to < html.length && /[\ud800-\udbff]/.test(html[to - 1])) to--; parts.push(`|${html.slice(at, to)}|`); at = to; }
  if (!Sheets.Spreadsheets.get(book, { fields: "sheets.properties(title)" }).sheets.some(s => s.properties.title === title)) Sheets.Spreadsheets.batchUpdate({ requests: [{ addSheet: { properties: { title } } }] }, book);
  const values = parts.map(p => [p]);
  while (values.length < (before || 0)) values.push([""]);
  if (values.length) Sheets.Spreadsheets.Values.batchUpdate({ valueInputOption: "RAW", data: [{ range: `'${title}'!A1`, values }] }, book);
  return parts.length;
}
const readPage_ = id => (Sheets.Spreadsheets.Values.batchGet(props_().getProperty("book"), { ranges: [`'${SCREEN}${id}'!A:A`] }).valueRanges[0].values || []).map(r => String(r[0] || "").slice(1, -1)).join("");
const print_ = html => web_(sha_(html));
function page_(who, sent) {
  const g = mods_().find(x => x.id === sent.id && x.kind === "page");
  if (!g || !sees_(who, g)) stop_("denied", "이 메뉴의 권한이 없습니다.");
  const html = readPage_(g.id);
  if (print_(html) !== g.print) stop_("setup", `${g.name}의 화면이 등록한 것과 다릅니다. 관리자가 다시 등록해야 합니다.`); // changed by hand, or being replaced
  return { html };
}
function table_(who, sent) {
  const g = mods_().find(x => x.id === sent.id && x.sheet);
  if (!g || !sees_(who, g)) stop_("denied", "이 메뉴의 권한이 없습니다.");
  try { return grid_(g, 1000); } catch (error) { stop_("setup", `${g.name}을(를) 지금 읽지 못했습니다. 관리자에게 알려 주세요.`); }
}
function mod_(first, sent) {
  return locked_(() => {
    const who = allowed_(sent, ACTS.mod), all = mods_(), old = sent.id ? all.find(g => g.id === sent.id) : null, given = sent.mod || {};
    if (sent.id && !old) stop_("bad", "메뉴를 찾지 못했습니다. 목록을 새로 열어 주세요.");
    if (sent.drop === true && old) {
      props_().deleteProperty(`g.${old.id}`);
      if (old.parts) keepPage_(old.id, "", old.parts);
      note_(who, old.name, "공용 메뉴에서 뺌");
      return { list: mods_() };
    }
    const list = (v, max) => (Array.isArray(v) ? v : []).map(x => line_(x, 40)).filter(Boolean).slice(0, max), url = line_(given.url, 400);
    const next = { id: old ? old.id : secret_().slice(0, 12), rev: old ? (old.rev || 0) + 1 : 1, made: old ? old.made : Date.now(), name: line_(given.name, 40), text: line_(given.text, 100), kind: ["table", "page"].includes(given.kind) ? given.kind : "link", on: given.on === true, who: ["all", "own"].includes(given.who) ? given.who : list(given.who, 20) };
    if (!next.name) stop_("bad", "메뉴 이름을 넣어 주세요.", "name");
    if (all.some(g => g.id !== next.id && squeeze(g.name) === squeeze(next.name))) stop_("bad", "같은 이름의 메뉴가 있습니다.", "name");
    if (!old && all.length >= 30) stop_("bad", "공용 메뉴는 30개까지 넣을 수 있습니다.");
    if (Array.isArray(next.who) && !next.who.length) stop_("bad", "볼 수 있는 부서를 적거나 ‘모든 직원’을 골라 주세요.", "who");
    const html = next.kind === "page" && typeof given.html === "string" ? given.html : "", keeps = old && old.kind === "page";
    if (next.kind === "page") {
      if (!html && !keeps) stop_("bad", "아티팩트의 HTML 파일을 골라 주세요.", "html");
      if (html && (html.length > 1000000 || !/<\w/.test(html))) stop_("bad", "HTML 파일이 아니거나 너무 큽니다(100만 자까지).", "html");
      if (html && /claude\.ai\/|docs\.google\.com\/spreadsheets\/d\/|script\.google\.com\/macros\//.test(html)) stop_("bad", "화면 안에 비공개 주소가 적혀 있어 등록하지 않았습니다. 주소를 뺀 파일이 필요합니다.", "html");
    }
    if (next.kind === "table" || (next.kind === "page" && url !== "-" && (url || (keeps && old.sheet)))) {
      Object.assign(next, { sheet: sheetId_(url) || (!url && old && old.sheet), tab: line_(given.tab, 100), cols: list(given.cols, 12) });
      if (!next.sheet) stop_("bad", "Google 시트의 주소를 확인해 주세요.", "url");
      if (!next.cols.length) stop_("bad", "직원에게 보여 줄 열의 이름을 적어 주세요.", "cols");
    } else if (next.kind === "link") {
      if (/^https:\/\/claude\.ai\//.test(url)) stop_("bad", "claude.ai의 주소는 직원마다 Claude 로그인이 필요하고 대화창이 함께 나와 넣지 않습니다.", "url");
      if (!SHOWS.test(url)) stop_("bad", "Google 문서, 시트, 드라이브, 웹 앱이나 이 앱과 같은 주소의 화면만 넣을 수 있습니다.", "url");
      next.url = url;
    }
    if ((next.url || next.sheet) && owned_(get_("set", {})).has(where_(next.url || next.sheet))) stop_("bad", "소유자 전용이거나 따로 권한을 정하는 자료입니다. 공용 메뉴에 넣지 않았습니다.", "url");
    if (next.sheet) {
      try { grid_(next, 1); } catch (error) { if (error && error.told) throw error; stop_("bad", "시트를 읽지 못했습니다. 본인 계정으로 열리는 시트인지 확인해 주세요.", "url"); }
    }
    if (html) {
      Object.assign(next, { print: print_(html), parts: keepPage_(next.id, html, keeps ? old.parts : 0) });
      if (print_(readPage_(next.id)) !== next.print) stop_("error", "화면을 그대로 저장하지 못했습니다. 다시 등록해 주세요."); // the earlier one is not shown either: its print no longer fits
    } else if (next.kind === "page") Object.assign(next, { print: old.print, parts: old.parts });
    else if (keeps) keepPage_(old.id, "", old.parts);
    put_(`g.${next.id}`, next);
    note_(who, next.name, [`공용 메뉴 ${old ? "수정" : "추가"}`, next.kind === "page" ? `아티팩트${html ? " 새 화면" : ""}${next.cols ? `: ${next.cols.join("·")}` : ""}` : next.kind === "table" ? `표: ${next.cols.join("·")}` : "바로가기", next.on ? "보임" : "숨김", next.who === "all" ? "모든 직원" : next.who === "own" ? "소유자만" : next.who.join("·")].join(", "));
    return { list: mods_() };
  });
}

// ---- Requests: the staff's own go into the gate's private sheet. The shared one is only read, unless the owner turned `forward` on. ----
/** The shared request sheet as it is now: the tabs of this and the last two months, or the first tab. Columns are found by their names. */
function source_(id) {
  const tabs = Sheets.Spreadsheets.get(id, { fields: "sheets.properties(sheetId,title,gridProperties)" }).sheets.map(s => s.properties).filter(t => t.gridProperties);
  const now = monthAt(Date.now()), months = tabs.filter(t => monthOf(t.title) && monthOf(t.title) <= now + 1).sort((a, b) => monthOf(b.title) - monthOf(a.title));
  const use = months.length ? months.slice(0, 3) : tabs.slice(0, 1);
  const all = Sheets.Spreadsheets.Values.batchGet(id, { ranges: use.map(t => `'${t.title.replace(/'/g, "''")}'`) }).valueRanges, lists = [], good = [];
  use.forEach((t, i) => {
    const values = all[i].values || [], { row, cols } = guess(values);
    if (!cols.title) return; // a new month whose columns are not there yet
    lists.push(readRows(values, { gid: t.sheetId, row, cols }, POLICY));
    good.push({ title: t.title, month: monthOf(t.title), names: (values[row] || []).map(squash), cols });
  });
  if (!good.length) stop_("bad", "시트에서 ‘요청 내용’ 열을 찾지 못했습니다.");
  return { rows: merge(lists), good };
}
const cell_ = (row, id) => row.cells[FIELDS.findIndex(f => f.id === id)] || "";
function asks_() {
  const rows = Sheets.Spreadsheets.Values.batchGet(props_().getProperty("book"), { ranges: [`'${ASK}'!A:K`] }).valueRanges[0].values || [];
  return rows.slice(1).map((r, i) => ({ id: r[0], at: r[1], by: r[2], person: r[3], dept: r[4], title: r[5], place: r[6] || "", detail: r[7] || "", due: r[8] || "", urgent: r[9] || "", sent: r[10] || "", line: i + 2 })).filter(a => a.id);
}
const show_ = ({ id, at, title, place, detail, due, urgent, sent }) => ({ id, at, title, place, detail, due, urgent, sent });
const korea_ = at => new Date(Date.parse(at) + 9 * 3600e3).toISOString().slice(0, 10);
const alike_ = a => row => squash(cell_(row, "title")) === squash(a.title) && squash(cell_(row, "person")) === squash(a.person) && squash(cell_(row, "date")) === squash(korea_(a.at));
/** Writes what is still waiting into the shared sheet. The caller holds the lock. A row that got there without an answer is found, not written twice. */
function forward_() {
  const set = get_("set", {});
  if (!set.forward || !set.requests) return;
  const book = props_().getProperty("book"), waiting = asks_().filter(a => a.sent === "대기" || a.sent === "쓰는 중");
  if (!waiting.length) return;
  const { rows, good } = source_(set.requests), tab = good.find(t => t.month === monthAt(Date.now())) || (good[0].month ? null : good[0]);
  const mark = (a, text) => Sheets.Spreadsheets.Values.batchUpdate({ valueInputOption: "RAW", data: [{ range: `'${ASK}'!K${a.line}`, values: [[text]] }] }, book);
  if (!tab) return; // this month's tab is not there yet: the next request tries again
  for (const a of waiting) {
    if (!(a.sent === "쓰는 중" && rows.some(alike_(a)))) {
      mark(a, "쓰는 중");
      const value = { title: a.title, dept: a.dept, person: a.person, date: korea_(a.at), place: a.place, detail: a.detail, due: a.due, urgent: a.urgent };
      const line = tab.names.map(name => { const f = Object.keys(value).find(k => tab.cols[k] && squash(tab.cols[k]) === name); return f ? value[f] : ""; });
      Sheets.Spreadsheets.Values.append({ values: [line] }, set.requests, `'${tab.title.replace(/'/g, "''")}'`, { valueInputOption: "RAW", insertDataOption: "INSERT_ROWS" });
    }
    mark(a, "완료");
  }
}
function ask_(first, sent) {
  return locked_(() => {
    const who = allowed_(sent, ACTS.ask), given = sent.ask || {}, a = { title: line_(given.title, 100), place: line_(given.place, 100), detail: line_(given.detail, 1000), due: line_(given.due, 10), urgent: given.urgent === true ? "긴급" : "" };
    if (!/^[\w-]{8,64}$/.test(given.id || "")) stop_("bad", "요청을 다시 열어 적어 주세요.");
    if (!squash(a.title)) stop_("bad", "제목을 넣어 주세요.", "title");
    if (a.due && !realDay(a.due)) stop_("bad", "희망일을 확인해 주세요.", "due");
    const before = asks_().find(x => x.id === given.id), wants = get_("set", {}).forward;
    if (before && before.by !== acct_(who)) stop_("bad", "요청을 다시 열어 적어 주세요.");
    // RAW: "=1+1" stays words and is never a formula. Who, when and from which department come from the account, not from the page.
    if (!before) Sheets.Spreadsheets.Values.append({ values: [[given.id, new Date().toISOString(), acct_(who), who.name, who.dept, a.title, a.place, a.detail, a.due, a.urgent, wants ? "대기" : ""]] }, props_().getProperty("book"), `'${ASK}'!A1`, { valueInputOption: "RAW", insertDataOption: "INSERT_ROWS" });
    try { forward_(); } catch (error) { /* kept as waiting, and shown so: the next request tries again */ }
    const mine = asks_().filter(x => x.by === acct_(who));
    if (!mine.some(x => x.id === given.id)) stop_("error", "저장되었는지 확인하지 못했습니다. 다시 눌러도 두 번 등록되지 않습니다.");
    return { mine: mine.map(show_) };
  });
}
/** What this person may see of the shared requests. Names, numbers and details go to administrators only. */
function status_(who) {
  const set = get_("set", {}), admin = who.role === "admin", all = asks_(), out = { mine: all.filter(a => a.by === acct_(who)).map(show_), rows: [], set: Boolean(set.requests), scope: admin ? "all" : who.scope, now: Date.now() };
  const depts = Array.isArray(who.scope) ? who.scope.map(squash) : null;
  if (set.requests && (admin || !depts || depts.length)) {
    const fields = ["title", "dept", "date", "place", "due", "urgent", "status", "category", ...(admin ? ["person", "detail", "ext"] : [])];
    out.rows = source_(set.requests).rows.filter(r => admin || !depts || depts.includes(squash(cell_(r, "dept"))))
      .map(r => ({ ...Object.fromEntries(fields.map(f => [f, cell_(r, f)])), done: r.done, hot: r.urgent }));
  }
  if (admin) out.asks = all.map(a => ({ ...show_(a), person: a.person, dept: a.dept }));
  return out;
}

/** Who has the shared ledger: an administrator, or whoever may see at least one department. */
const boards_ = (m, set) => Boolean(set.requests) && can_(m, "status") && (m.role === "admin" || m.scope === "all" || m.scope.length > 0);
/**
 * The shared ledger for the ledger's own page (#402): every month, five columns, this account's departments. Nobody, administrators included, gets a name, an extension
 * or a note here. The columns are picked by name and written out anew, so one that is added to the sheet later does not come along.
 * The page counts a request that was carried over to another month once. Without names it could take two people's for one, and one's "done" for the other's. So the server, which
 * knows the names, numbers the requests: the same number in two months is the same request. A row without a date, a department or a person is never the same as another.
 */
const BOARD = [["date", "신청날짜"], ["dept", "신청부서"], ["category", "카테고리"], ["title", "신청내용"], ["status", "처리여부"]], MARKS = ["신청자", "비고"]; // the number of the request, and nothing but the word 이월 where the remark starts with it
function board_(who) {
  const id = get_("set", {}).requests, all = who.role === "admin" || who.scope === "all", depts = all ? [] : who.scope.map(squash);
  if (!boards_(who, { requests: id })) stop_("denied", "이 기능의 권한이 없습니다.");
  try {
    const tabs = Sheets.Spreadsheets.get(id, { fields: "sheets.properties(sheetId,title,gridProperties)" }).sheets.map(s => s.properties).filter(t => t.gridProperties && monthOf(t.title));
    const got = tabs.length ? Sheets.Spreadsheets.Values.batchGet(id, { ranges: tabs.map(t => `'${t.title.replace(/'/g, "''")}'`), valueRenderOption: "UNFORMATTED_VALUE", dateTimeRenderOption: "SERIAL_NUMBER" }).valueRanges : [];
    const numbers = new Map(); let alone = 0;
    return { now: Date.now(), tabs: tabs.map((t, i) => {
      const values = got[i].values || [], { row, cols } = guess(values), out = { name: t.title.trim(), month: monthOf(t.title), rows: [] };
      if (!cols.title || !cols.dept || Object.keys(cols).length < 4) return out; // not surely the header: nothing of it is shown, and the page names the tab
      const rows = readRows(values, { gid: t.sheetId, row, cols }, POLICY).filter(r => all || depts.includes(squash(cell_(r, "dept"))));
      const count = new Map(), number = r => {
        const parts = ["date", "dept", "person", "title"].map(f => squash(cell_(r, f)));
        if (!parts.every(Boolean)) return `#${++alone}`;
        const name = JSON.stringify(parts), nth = (count.get(name) || 0) + 1;
        count.set(name, nth);
        if (!numbers.has(name + nth)) numbers.set(name + nth, numbers.size + 1);
        return String(numbers.get(name + nth));
      };
      out.rows = [[...BOARD.map(b => b[1]), ...MARKS], ...rows.map(r => [...BOARD.map(([f]) => { const v = cell_(r, f); return f === "date" && /^\d{5}(\.\d+)?$/.test(v) ? Number(v) : v; }), number(r), /^이월/.test(cell_(r, "detail")) ? "이월" : ""])];
      return out;
    }) };
  } catch (error) { stop_("setup", "업무협조 요청 대장을 지금 읽지 못했습니다. 관리자에게 알려 주세요."); }
}

// ---- The shared schedule: the same sheet and rules as its own web app (docs/shared-schedule.md). ----
const PLAN_LOG = "'기록'";
const planRows_ = id => opsOf(Sheets.Spreadsheets.Values.batchGet(id, { ranges: [`${PLAN_LOG}!A:P`] }).valueRanges[0].values || []);
function plan_() {
  const id = get_("set", {}).plan;
  if (!id) stop_("setup", "공동 일정이 아직 연결되지 않았습니다. 관리자에게 알려 주세요.");
  return { id, ops: planRows_(id) };
}
// Whose a schedule is stands in the gate's own sheet, which nobody else can write to. The names in the shared sheet are only for reading:
// another app, GPT or a hand may have written them, and a name can pass to somebody else.
// One row: from this version of the schedule on, these accounts registered it and are in charge. An empty one is not known: administrators only.
const TIE_COLUMNS = ["일정 ID", "판", "그 판의 기록 시각", "등록 계정", "담당 계정", "적은 계정", "적은 시각"];
function ties_() {
  const out = new Map();
  if (!props_().getProperty("ties")) return out;
  const rows = Sheets.Spreadsheets.Values.batchGet(props_().getProperty("book"), { ranges: [`'${TIES}'!A:G`] }).valueRanges[0].values || [];
  for (const r of rows.slice(1)) {
    if (!out.has(r[0])) out.set(r[0], []);
    out.get(r[0]).push({ rev: Number(r[1]), at: r[2], by: r[3] || "", who: r[4] || "" });
  }
  return out;
}
/** The caller holds the lock. */
function tie_(who, event, rev, at, by, charge) {
  const store = props_(), book = store.getProperty("book");
  if (!store.getProperty("ties")) {
    if (!Sheets.Spreadsheets.get(book, { fields: "sheets.properties(title)" }).sheets.some(s => s.properties.title === TIES)) Sheets.Spreadsheets.batchUpdate({ requests: [{ addSheet: { properties: { title: TIES } } }] }, book);
    Sheets.Spreadsheets.Values.batchUpdate({ valueInputOption: "RAW", data: [{ range: `'${TIES}'!A1`, values: [TIE_COLUMNS] }] }, book);
    store.setProperty("ties", "1");
  }
  Sheets.Spreadsheets.Values.append({ values: [[event, String(rev), at, by, charge, acct_(who), new Date().toISOString()]] }, book, `'${TIES}'!A1`, { valueInputOption: "RAW", insertDataOption: "INSERT_ROWS" });
}
/** The accounts behind a schedule as it is now. A row counts only if its version was really applied, and the one in charge only until somebody else's record named another. */
function holders_(ties, e) {
  const row = (ties.get(e.id) || []).filter(t => e.history[t.rev - 1] && e.history[t.rev - 1].at === t.at).pop();
  if (!row) return { by: "", who: "" };
  return { by: row.by, who: e.who && !e.history.slice(row.rev).some(h => h.changes.some(c => c[0] === "who")) ? row.who : "" };
}
const holds_ = (held, who) => who.role === "admin" || held.by === acct_(who) || held.who === acct_(who);
function planAll_(who, ops) {
  const all = members_(), people = all.filter(m => m.on && can_(m, "plan")).map(m => ({ id: m.id, name: m.name })), ties = ties_(), admin = who.role === "admin";
  const events = [...replay(ops).events.values()].filter(e => !e.dropped).map(e => ({ id: e.id, held: holders_(ties, e) })), member = number => (all.find(m => acct_(m) === number) || { id: "" }).id;
  const got = { ops, me: { name: who.name, role: who.role }, team: people.map(p => p.name), people, mine: admin ? [] : events.filter(e => holds_(e.held, who)).map(e => e.id),
    ...(admin ? { ties: Object.fromEntries(events.map(e => [e.id, { by: member(e.held.by), who: member(e.held.who) }])) } : {}) };
  return { ...got, stamp: web_(sha_(JSON.stringify(got))), now: Date.now() };
}
function planRead_(who, sent) {
  const all = planAll_(who, plan_().ops);
  return sent.stamp === all.stamp ? { same: true, now: all.now } : all;
}
function planSave_(first, sent) {
  return locked_(() => {
    const who = allowed_(sent, ACTS.planSave); // again: it may have been taken away while waiting for the others
    const { id, ops } = plan_(), given = sent.op || {}, op = {}, now = list => planAll_(who, list);
    const refuse = ({ code, why, field }, list = ops) => ({ ok: false, code, why, field, all: now(list) });
    if (ops.some(o => o.id === given.id)) return replay(ops).odd.some(o => o.id === given.id) ? refuse({ code: "late", why: "앞의 요청이 반영되지 않았습니다. 최신 내용을 확인하고 다시 고쳐 주세요." }) : { all: now(ops) };
    for (const k of ["id", "event", "act", "base", ...PLAN_FIELDS]) op[k] = line_(given[k], 2000);
    Object.assign(op, { at: new Date().toISOString(), by: who.name, via: "app" }); // never taken from the page
    const { events } = replay(ops), target = events.get(op.event), held = target ? holders_(ties_(), target) : { by: acct_(who), who: "" };
    if (op.act !== "add" && target && !holds_(held, who)) return refuse({ code: "own", why: "등록한 사람, 담당자, 관리자만 고칠 수 있습니다." });
    const done = judge(events, op);
    if (!done.event) return refuse(done);
    // An unchanged name keeps the account it had, or none. Only a person chosen now, by number, is put in charge.
    if (!target || (op.act === "edit" && done.event.who !== target.who)) {
      const chosen = done.event.who && given.whoId ? members_().find(m => m.id === given.whoId) : null;
      if (given.whoId && done.event.who && !(chosen && chosen.on && can_(chosen, "plan") && chosen.name === done.event.who)) return refuse({ code: "who", why: "그사이 담당의 계정이 바뀌었습니다. 담당을 다시 골라 주세요.", field: "who" });
      tie_(who, op.event, done.event.rev, op.at, held.by, chosen ? acct_(chosen) : ""); // first: a row without its record counts for nothing
    }
    const kept = Object.fromEntries(PLAN_FIELDS.map(f => [f, op.act === "drop" ? (f === "title" ? done.event.title : "") : done.event[f]]));
    Sheets.Spreadsheets.Values.append({ values: [rowOf({ ...op, ...kept })] }, id, `${PLAN_LOG}!A1`, { valueInputOption: "RAW", insertDataOption: "INSERT_ROWS" });
    const after = planRows_(id), good = after.some(o => o.id === op.id) && !replay(after).odd.some(o => o.id === op.id);
    return good ? { all: now(after) } : refuse({ code: "late", why: "거의 동시에 다른 기록이 들어와 반영되지 않았습니다. 최신 내용을 확인하고 다시 고쳐 주세요." }, after);
  });
}
/** An administrator says which accounts a schedule belongs to: one written elsewhere, or one whose account is gone. Nothing is guessed from names. */
function planTie_(first, sent) {
  return locked_(() => {
    const who = allowed_(sent, ACTS.planTie), { ops } = plan_(), e = replay(ops).events.get(sent.event), now = () => ({ all: planAll_(who, ops) });
    if (!e || e.dropped) return { ok: false, code: "gone", why: "일정이 없거나 이미 삭제되었습니다", ...now() };
    if (Number(sent.base) !== e.rev) return { ok: false, code: "late", why: "다른 사람이 먼저 고쳤습니다. 최신 내용을 확인하고 다시 골라 주세요", ...now() };
    const held = holders_(ties_(), e), all = members_(), pick = (id, kept) => {
      if (id === undefined) return kept;
      if (id === "") return "";
      const m = all.find(x => x.id === id);
      if (!m || !m.on || !can_(m, "plan")) stop_("bad", "공동 일정을 쓸 수 있는 계정을 골라 주세요.");
      return acct_(m);
    };
    const by = pick(sent.by, held.by), charge = e.who ? pick(sent.who, held.who) : "";
    tie_(who, e.id, e.rev, e.history[e.rev - 1].at, by, charge);
    const name = number => (all.find(m => acct_(m) === number) || { name: number ? "이전 계정" : "없음" }).name;
    note_(who, "공동 일정", `계정 연결 ${e.id}: 등록 ${name(by)}, 담당 ${name(charge)}`);
    return now();
  });
}
