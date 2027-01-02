// Google Apps Script: reads the sheet, keeps the state, sends the alerts. Runs in the owner's account only.
const SITE = "https://hansom81-art.github.io/AB-Management-Test/workspace/alert/";
/** Raised by hand, only when a change is worth asking the owner to paste the code again. VERSION is added by build.py. */
const LEVEL = 8;
/** The public list of deployed projects. New projects and alerts change that file only, never this script. */
const NEWS = "https://hansom81-art.github.io/AB-Management-Test/install/projects.json";
const PUSH_HOSTS = /^https:\/\/(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com|[\w-]+\.notify\.windows\.com)\//;
const props = () => PropertiesService.getScriptProperties();
const load = (name, other) => JSON.parse(props().getProperty(name) ?? "null") ?? other;
const save = (name, value) => props().setProperty(name, JSON.stringify(value));
const bytes = list => list.map(b => b & 255), signed = list => list.map(b => (b << 24) >> 24);
const hmac = (key, data) => bytes(Utilities.computeHmacSha256Signature(signed(data), signed(key)));
const sha = data => bytes(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, signed(data)));
const web = data => Utilities.base64EncodeWebSafe(signed(data)).replace(/=+$/, "");
const unweb = text => bytes(Utilities.base64DecodeWebSafe(text + "=".repeat((4 - (text.length % 4)) % 4)));
/** Apps Script has no random bytes. getUuid is backed by a secure generator (122 bits each), so three are hashed together. */
const random = n => sha(ascii(Utilities.getUuid() + Utilities.getUuid() + Utilities.getUuid())).slice(0, n);
const newId = () => web(random(9));
const policyNow = () => ({ ...POLICY, ...load("policy", {}) });

/** Script properties hold 9 KB each and 500 KB in all. A new copy is complete before the old one is let go. */
function loadItems() {
  const at = load("items");
  if (!at) return null;
  const all = props().getProperties(); // one call, however many parts there are
  const text = Array.from({ length: at.parts }, (_, i) => all[`items.${at.copy}.${i}`]).join("");
  return JSON.parse(Utilities.ungzip(Utilities.newBlob(Utilities.base64Decode(text), "application/x-gzip")).getDataAsString());
}
function saveItems(items) {
  const text = Utilities.base64Encode(Utilities.gzip(Utilities.newBlob(JSON.stringify(items))).getBytes());
  if (text.length > 220000) throw new Error("시트의 요청이 너무 많아 저장할 수 없습니다. 오래된 요청을 다른 탭으로 옮겨 주세요.");
  const old = load("items"), copy = old && old.copy === "a" ? "b" : "a", parts = text.match(/.{1,8000}/g);
  props().setProperties(Object.fromEntries(parts.map((p, i) => [`items.${copy}.${i}`, p])));
  save("items", { copy, parts: parts.length });
  for (let i = 0; i < (old ? old.parts : 0); i++) props().deleteProperty(`items.${old.copy}.${i}`);
}

function tabs(sheet) {
  return Sheets.Spreadsheets.get(sheet, { fields: "sheets.properties(sheetId,title,gridProperties)" }).sheets.map(s => s.properties)
    .filter(t => t.gridProperties);
}
const range = tab => `'${tab.replace(/'/g, "''")}'`;
const table = (sheet, tab) => Sheets.Spreadsheets.Values.get(sheet, range(tab)).values ?? [];
/**
 * Months connected by themselves: the chosen tab and every tab named after a later month, from two months ago on. Other tabs are never read.
 * A tab that has fitted once and no longer does is an error. A new one that does not fit yet is only named in `odd`.
 */
function readMonths(config, policy) {
  const now = monthAt(Date.now()), low = Math.max(config.month, now - 2), month = t => monthOf(t.title);
  const use = tabs(config.sheet).filter(t => t.sheetId === config.gid || month(t) >= low).sort((a, b) => month(b) - month(a));
  if (!use.length) throw new Error("설정한 탭이 시트에 없습니다");
  const all = Sheets.Spreadsheets.Values.batchGet(config.sheet, { ranges: use.map(t => range(t.title)) }).valueRanges;
  const proven = load("tabs", [config.gid]), lists = [], good = [], odd = [];
  use.forEach((t, i) => {
    const values = all[i].values ?? [];
    try { lists.push(readRows(values, { ...config, gid: t.sheetId, row: headerRow(values, config) }, policy)); good.push(t); } catch (error) {
      if (proven.includes(t.sheetId)) throw error;
      odd.push(t.title);
    }
  });
  if (!good.length) throw new Error(`시트의 양식이 바뀌었습니다: ${odd.join(", ")}`);
  return { rows: merge(lists), raw: lists.reduce((n, l) => n + l.length, 0), extra: [], good, odd, missing: now >= config.month && !good.some(t => month(t) === now) };
}
/** Follows the tab by its number, so renaming it is harmless. */
function readSheet(config, policy) {
  if (config.month) return readMonths(config, policy);
  const list = tabs(config.sheet), tab = list.find(t => t.sheetId === config.gid);
  if (!tab) throw new Error("설정한 탭이 시트에 없습니다");
  const values = table(config.sheet, tab.title);
  return { rows: readRows(values, config, policy), extra: list.filter(t => !config.known.includes(t.sheetId)).map(t => t.sheetId), month: monthOf(tab.title), head: values[config.row] };
}
/** A connection made before months were followed, or whose tab got a month's name since: the same one, with the later months (#261). */
function widened(config, { month, head }) {
  const cols = { ...config.cols }, used = Object.values(cols).map(squash), names = guess([head]).cols;
  for (const id of ["category", "ext"]) if (!cols[id] && names[id] && !used.includes(squash(names[id]))) cols[id] = names[id]; // columns that version did not offer
  return { ...config, cols, month };
}

function locked(work) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw new Error("다른 작업이 진행 중입니다. 잠시 뒤 다시 눌러 주세요.");
  try { return work(); } finally { lock.releaseLock(); }
}

function vapid() {
  let secret = props().getProperty("vapid");
  if (!secret) props().setProperty("vapid", secret = web(toBytes(scalar(random(32)))));
  return toInt(unweb(secret));
}

/** A short mark for an address, so that the address itself is never shown. alert.js makes the same one. */
const idOf = endpoint => web(sha(ascii(endpoint)).slice(0, 6));
const gone = code => code === 404 || code === 410; // RFC 8030: this address will never work again
const serverOf = endpoint => (/googleapis/.test(endpoint) ? "Google" : /mozilla/.test(endpoint) ? "Mozilla" : /apple/.test(endpoint) ? "Apple" : "Microsoft") + " 알림 서버";
/**
 * The last trouble with sending. Before #186 the script wrote these words when it dropped a dead address, even if the phone in use was fine.
 * They stay in the store after the code is replaced. A registration that is still listed was not the dead one.
 */
function troubleNow() {
  const last = load("pushTrouble");
  return last && last.text === "휴대폰 등록이 만료되었습니다. 다시 등록해 주세요." && load("devices", []).length ? null : last;
}
/** What an answer means and what to do. Holds the kind of server and the code only. */
function meaning(d, code, fresh) {
  const from = serverOf(d.endpoint);
  if (gone(code)) return fresh ? `방금 만든 등록을 ${from}가 받지 않았습니다(${code}). 같은 등록을 반복하지 마세요. 삼성 인터넷이면 Chrome에서 이 화면을 열어 한 번만 등록해 주세요.`
    : `휴대폰 등록이 만료되었습니다(${code}). 설정에서 ‘이 휴대폰에서 알림 받기’를 한 번 눌러 주세요.`;
  if (!code) return `${from}에 연결하지 못했습니다. 다음 알림 때 다시 보냅니다. 다시 등록할 필요는 없습니다.`;
  if (code === 429 || code >= 500) return `${from}가 잠시 받지 못합니다(${code}). 다음 알림 때 다시 보냅니다. 다시 등록할 필요는 없습니다.`;
  return `${from}가 발송을 거부했습니다(${code}). 다시 등록하지 말고 이 문구를 GPT나 Claude에게 알려 주세요.`;
}
/** JSON whose every character is one byte, as ascii() needs. */
const plain = value => JSON.stringify(value).replace(/[\u007f-\uffff]/g, c => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
/** One message to one device. The answer's code, or 0 when there was none. */
function deliver(d, message, secret, ttl) {
  const now = Date.now(), part = value => web(ascii(JSON.stringify(value)));
  const claim = `${part({ typ: "JWT", alg: "ES256" })}.${part({ aud: d.endpoint.match(/^https:\/\/[^/]+/)[0], exp: Math.floor(now / 1000) + 43200, sub: SITE })}`;
  const body = seal(ascii(plain({ ...message, s: now, u: message.k === "app" ? undefined : props().getProperty("app") })), { p256dh: unweb(d.p256dh), auth: unweb(d.auth) }, hmac, random);
  try {
    return UrlFetchApp.fetch(d.endpoint, {
      method: "post", contentType: "application/octet-stream", payload: signed(body), muteHttpExceptions: true, followRedirects: false,
      headers: { "Content-Encoding": "aes128gcm", TTL: String(ttl ?? 86400), Urgency: message.k === "day" ? "normal" : "high",
        Topic: message.r ?? (message.k === "app" ? web(sha(ascii(message.p))).slice(0, 32) : message.k), Authorization: `vapid t=${claim}.${web(sign(secret, sha(ascii(claim)), random))}, k=${web(publicKey(secret))}` },
    }).getResponseCode();
  } catch (error) { return 0; } // no answer: tried again at the next turn
}
/**
 * Sends to every registered device. A device that no longer exists is removed. True when at least one accepted it.
 * The caller holds the script lock: a registration made meanwhile would be overwritten by the list saved here.
 */
function push(message, ttl) {
  const devices = load("devices", []), now = Date.now(), secret = devices.length ? vapid() : null, dead = [];
  let ok = false, trouble = "";
  devices.forEach((d, i) => {
    const fresh = i === devices.length - 1 && now - d.at < 10 * MIN;
    let code = deliver(d, message, secret, ttl);
    if (fresh && gone(code)) { Utilities.sleep(3000); code = deliver(d, message, secret, ttl); } // once more before a new registration is thrown away
    d.last = { at: now, code };
    if (code >= 200 && code < 300) ok = true;
    else if (!gone(code) || fresh) trouble = meaning(d, code, fresh);
    if (gone(code)) dead.push(d);
  });
  if (devices.length) save("devices", devices.filter(d => !dead.includes(d)));
  if (dead.length) save("gone", [...load("gone", []), ...dead.map(d => idOf(d.endpoint))].slice(-10));
  const before = load("pushTrouble");
  if (trouble) save("pushTrouble", { at: now, text: trouble });
  else if (dead.length && !ok) save("pushTrouble", { at: now, text: meaning(dead[0], dead[0].last.code, false) });
  // Not a failure of the phone in use, but the owner of two phones has to know.
  else if (dead.length) save("pushTrouble", { at: now, old: 1, text: `예전 등록 ${dead.length}개가 만료되어 지웠습니다. 지금 등록된 휴대폰의 알림은 정상으로 보냈습니다. 휴대폰을 한 대만 쓰면 할 일이 없습니다.` });
  else if (ok && before && !(before.old && now - before.at < DAY)) props().deleteProperty("pushTrouble");
  return ok;
}
/** Used only when no phone accepted the alert. Says nothing about the request. */
function mail(subject) {
  MailApp.sendEmail(Session.getEffectiveUser().getEmail(), `[AB WORKSPACE] ${subject}`,
    `휴대폰 알림을 보내지 못해 메일로 알립니다.\n내용은 로그인한 뒤 확인하세요.\n\n${props().getProperty("app") ?? ""}`);
}

/**
 * The second time trigger (#211): tells the owner that a project was deployed and checked. Reads a public file and works without a sheet.
 * An alert that no phone accepted is tried again every five minutes. After an hour it goes out once by mail.
 */
function news() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;
  try {
    const now = Date.now(), state = load("news", { done: [], tries: {} });
    if (state.off) return;
    try {
      const answer = UrlFetchApp.fetch(NEWS, { muteHttpExceptions: true, followRedirects: false });
      if (answer.getResponseCode() !== 200) throw new Error(`앱 목록 응답 ${answer.getResponseCode()}`);
      const data = JSON.parse(answer.getContentText());
      for (const e of freshNews(data.events, state.done, now)) {
        const p = data.projects.find(p => p.id === e.project);
        if (!p) continue;
        const title = `${p.name} ${e.stage === "final" ? "완료" : "시험판"}${e.update ? " 업데이트" : ""}`;
        const left = Math.floor((Date.parse(e.until) - now) / 1000), tries = (state.tries[e.id] ?? 0) + 1;
        let how = push({ k: "app", p: p.id, e: e.id, t: title, b: `${e.line} (${e.version}) 눌러서 설치하거나 여세요.` }, Math.min(left, 2419200)) ? "push" : "";
        if (!how && tries >= 12) {
          MailApp.sendEmail(Session.getEffectiveUser().getEmail(), `[프로젝트 알림] ${title}`, `${e.line}\n버전 ${e.version}\n\n설치와 열기: ${NEWS.replace("projects.json", "")}?p=${p.id}&e=${e.id}\n\n휴대폰 알림을 보내지 못해 메일로 알립니다.`);
          how = "mail";
        }
        if (how) { state.done = [...state.done, e.id].slice(-50); delete state.tries[e.id]; state.last = { at: now, title, how }; } else state.tries = { [e.id]: tries };
        save("news", state); // at once: a run that dies later repeats nothing that was sent
      }
      state.ok = now;
      state.error = "";
    } catch (error) { state.error = explain(error); }
    save("news", state);
  } finally { lock.releaseLock(); }
}
const triggers = name => ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === name);
/** Opening the page is enough to start project alerts, unless the owner turned them off. */
function newsOn() {
  if (!load("news", {}).off && !triggers("news").length) ScriptApp.newTrigger("news").timeBased().everyMinutes(5).create();
}
/**
 * Google does not say which version a trigger made by an earlier deployment runs. So the first opening after the code was replaced makes
 * them again. The new one comes first: a failure leaves the old one working. A paused check stays paused.
 */
function renewTriggers() {
  if (props().getProperty("made") === VERSION) return;
  locked(() => {
    for (const [name, minutes] of [["tick", 1], ["news", 5]]) {
      const old = triggers(name);
      if (!old.length) continue;
      ScriptApp.newTrigger(name).timeBased().everyMinutes(minutes).create();
      old.forEach(t => ScriptApp.deleteTrigger(t));
    }
    props().setProperty("made", VERSION);
  });
}
function setNews(on) {
  locked(() => save("news", { done: [], tries: {}, ...load("news", {}), off: !on }));
  if (on) newsOn(); else triggers("news").forEach(t => ScriptApp.deleteTrigger(t));
}

/** Google's words with the likely cause and what to do. Unknown words are shown as they are. */
function explain(error) {
  const text = String((error && error.message) ?? error).slice(0, 200), low = text.toLowerCase();
  const known = TROUBLE.find(t => t.match.some(m => low.includes(m)));
  return known ? `${known.cause} ${known.fix} (${text})` : text;
}

/** The time trigger. Reads the sheet instead of waiting for edit events, which API and script changes never raise. */
function tick() {
  const began = Date.now(), config = load("config"), policy = policyNow();
  if (!config) return;
  const today = new Date(began + KST).toISOString().slice(0, 10);
  let used = load("used", {});
  if (used.day !== today) used = { day: today, ms: 0 };
  if (!turn(began, policy, used.ms)) return;
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;
  try {
    const health = load("health", {});
    health.code = VERSION;
    try {
      check(config, policy, began, today, health);
      Object.assign(health, { ok: Date.now(), fails: 0, error: "" });
    } catch (error) {
      health.fails = (health.fails ?? 0) + 1;
      health.error = explain(error);
      if (health.fails >= 3 && !(began - health.told < 240 * MIN) && working(began, policy) === began) {
        health.told = began;
        if (!push({ k: "stop" })) mail("업무 요청 확인이 멈췄습니다");
      }
    }
    try { audit(began, health); } catch (error) {
      const day = auditDay(began), last = health.auditError;
      health.auditError = { day, at: Date.now(), tries: (last && last.day === day ? last.tries : 0) + 1, text: explain(error) };
    }
    save("health", health);
  } finally {
    save("used", { ...used, ms: used.ms + Date.now() - began });
    lock.releaseLock();
  }
}
/** Notes that the saved state equals the sheet again: when, what changed, and the longest a change can have waited for this look. */
function synced(before, items, now, health) {
  const wait = health.sync ? now - health.sync : 0, what = differences(before, items);
  health.gap = Math.max(health.gap ?? 0, wait);
  if (differs(what)) health.change = { at: now, wait, ...what };
  health.sync = now;
}
/**
 * Once a day from 18:00 (#269): reads the sheet again, apart from the check a moment ago, and compares every request with what is saved.
 * A difference is put right as any other change is, so it alerts too, and looked at once more. No trigger of its own: the time trigger that
 * runs anyway takes the first turn after 18:00, and every later turn tries again until it has succeeded.
 */
function audit(now, health) {
  const day = auditDay(now);
  if (health.audit && health.audit.day === day) return;
  const fixed = { added: 0, edited: 0, marked: 0, gone: 0 };
  for (let tries = 1; tries <= 3; tries++) {
    const config = load("config"), policy = policyNow(), sheet = readSheet(config, policy), before = loadItems(); // the check above may have widened it
    if (!before) throw new Error("저장된 기록이 없습니다. 설정에서 다시 시작해 주세요.");
    const what = differences(before, compare(before, sheet.rows, now, policy, newId).items);
    if (!differs(what)) {
      health.audit = { day, at: Date.now(), rows: sheet.rows.length, done: sheet.rows.filter(r => r.done).length, twice: (sheet.raw ?? sheet.rows.length) - sheet.rows.length,
        tabs: sheet.good ? sheet.good.length : 1, odd: (sheet.odd ?? []).length, missing: !!sheet.missing, fixed, gap: health.gap ?? 0 };
      health.gap = 0;
      delete health.auditError;
      return;
    }
    for (const k of Object.keys(fixed)) fixed[k] += what[k];
    check(config, policy, Date.now(), new Date(now + KST).toISOString().slice(0, 10), health);
  }
  throw new Error("점검하는 동안 시트가 계속 바뀌었습니다");
}
function check(config, policy, now, today, health) {
  const before = loadItems();
  let sheet = readSheet(config, policy);
  const wide = sheet.month ? widened(config, sheet) : null;
  if (wide) sheet = readSheet(wide, policy);
  const { rows, extra, good, odd, missing } = sheet;
  // Starting over in silence would mark requests nobody has read as known.
  if (!before) throw new Error("저장된 기록이 없습니다. 설정에서 다시 시작해 주세요.");
  const { items, added } = compare(before, rows, now, policy, newId);
  if (wide) {
    // A month that was already there when the sheet was connected holds old requests. One made since then holds only new ones.
    const quiet = rows.filter(r => added.includes(r.id) && Object.keys(r.place).every(g => Number(g) !== config.gid && config.known.includes(Number(g)))).map(r => r.id);
    items.filter(x => quiet.includes(x.i)).forEach(x => { x.s = x.s ?? now; delete x.t; });
    health.wide = { at: now, quiet: quiet.length };
  }
  // Saved before sending: a run that dies in between repeats an alert and never loses one.
  if (JSON.stringify(before) !== JSON.stringify(items)) saveItems(items);
  synced(before, items, now, health);
  if (wide) save("config", wide); // after the requests: a run that dies in between does this step again
  if (good && String(load("tabs", [])) !== String(good.map(t => t.sheetId))) save("tabs", good.map(t => t.sheetId));
  let any = false, failed = false;
  const list = due(items, now, policy);
  for (const note of notices(list)) {
    const about = note.r ? list.filter(x => x.i === note.r) : list;
    const row = note.r && rows.find(x => x.id === note.r), words = row ? gist(row.cells, policy) : "";
    let ok = push(words ? { ...note, b: words } : note);
    if (!ok && about.some(x => !x.n)) { mail("새 업무 요청이 있습니다"); ok = true; }
    if (ok) { about.forEach(x => sent(x, now, policy)); any = true; } else failed = true;
  }
  if (any) saveItems(items);
  if (extra.length && !health.tab) { health.tab = 1; push({ k: "tab" }); }
  // A month's tab with other columns, or none by the 4th: said once, after ten minutes, because someone may still be making it.
  if ((odd && odd.length) || (missing && new Date(now + KST).getUTCDate() >= 4)) {
    health.odd = health.odd ?? now;
    if (!health.tab && now - health.odd >= 10 * MIN && working(now, policy) === now && push({ k: "month" })) health.tab = 1;
  } else delete health.odd;
  if (!extra.length && !health.odd) delete health.tab;
  // The morning message is how the user notices that everything has stopped: it does not come.
  if (policy.daily && working(now, policy) === now && props().getProperty("day") !== today) {
    props().setProperty("day", today);
    if (!any && !push({ k: "day", n: items.filter(waiting).length })) mail("휴대폰 알림이 연결되어 있지 않습니다");
  }
  if (failed) throw new Error("휴대폰으로 알림을 보내지 못했습니다");
}

// ---- The page. Only the owner's Google account can open it or call what follows (appsscript.json: MYSELF). ----
// What Google or the page calls by name is a function declaration: other forms are not documented to work there.

function doGet(e) {
  const url = ScriptApp.getService().getUrl();
  if (/\/exec$/.test(url)) props().setProperty("app", url);
  try { renewTriggers(); } catch (error) { /* the triggers at hand go on; the next opening tries again */ }
  try { newsOn(); } catch (error) { save("news", { done: [], tries: {}, ...load("news", {}), error: explain(error) }); }
  const { r, s, g, sub, v } = (e && e.parameter) ?? {};
  // Only the ledger may be shown inside another page: AB WORKSPACE does so (#277). It changes nothing but the list of
  // phone numbers, asks for the owner's Google login as before, and stops by itself on any other site (prototypes/live-ledger/board.html).
  if (v === "ledger") return HtmlService.createHtmlOutput(LEDGER).setTitle("업무협조 현황판 · AB WORKSPACE").addMetaTag("viewport", "width=device-width, initial-scale=1")
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
  const start = JSON.stringify({ r, s, g, sub }).replace(/</g, "\\u003c");
  return HtmlService.createHtmlOutput(PAGE.replace("/*START*/null", () => start)).setTitle("업무 요청 · AB WORKSPACE")
    .addMetaTag("viewport", "width=device-width, initial-scale=1");
}

function newsNow() {
  const n = load("news", {});
  return { on: triggers("news").length > 0, off: !!n.off, ok: n.ok, error: n.error, last: n.last };
}
/** Everything the page shows. The words come from the sheet each time and are not stored here. */
function view() {
  const config = load("config"), policy = policyNow(), health = load("health", {});
  const out = { fields: FIELDS.map(({ id, name }) => ({ id, name })), policy, health, set: !!config, app: props().getProperty("app"),
    devices: load("devices", []).map(d => ({ id: idOf(d.endpoint), at: d.at,
      sent: !d.last ? "" : d.last.code >= 200 && d.last.code < 300 ? `${serverOf(d.endpoint)}가 받음` : `${serverOf(d.endpoint)} 응답 ${d.last.code || "없음"}` })), trouble: troubleNow(), version: VERSION, level: LEVEL,
    receipts: load("receipts", []), on: triggers("tick").length > 0, news: newsNow(), now: Date.now(), site: SITE, list: [] };
  if (!config) return out;
  try {
    const { rows, extra, good, odd, missing } = readSheet(config, policy);
    if (good) out.months = { good: good.map(t => t.title), odd, missing };
    const { items } = compare(loadItems(), rows, Date.now(), policy, newId), byId = new Map(items.map(x => [x.i, x]));
    const known = new Set((loadItems() ?? []).map(x => x.i));
    out.extra = extra.length;
    // A row that the trigger has not met yet has no lasting id, so it waits for the next turn.
    out.list = rows.filter(row => known.has(row.id)).map(row => {
      const x = byId.get(row.id);
      return { id: x.i, cells: row.cells, urgent: !!x.u, at: x.a, seen: x.s, edited: x.e, alerts: x.n ?? 0, old: x.s === x.a && !x.n,
        state: x.d || x.x ? "done" : x.s ? "seen" : "new", inSheet: !!x.x };
    });
  } catch (error) { out.error = explain(error); }
  return out;
}

/**
 * The ledger page (?v=ledger, #269): every tab named after a month, as the workbook holds it, and how the checks that run without any page are doing.
 * Read at this moment and not stored. `gone`: the sheet may not be seen any more, so the page empties itself.
 */
function ledger() {
  const config = load("config"), health = load("health", {});
  const out = { tabs: [], phones: load("phones", {}), app: props().getProperty("app"), sync: { on: triggers("tick").length > 0, at: health.sync, change: health.change, audit: health.audit, auditError: health.auditError, fails: health.fails ?? 0, error: health.error } };
  if (!config) return { ...out, gone: true, error: "시트가 연결되어 있지 않습니다. ‘업무 요청’ 화면의 설정에서 연결하세요." };
  out.link = `https://docs.google.com/spreadsheets/d/${config.sheet}/edit`;
  try {
    const months = tabs(config.sheet).filter(t => monthOf(t.title));
    if (!months.length) return out;
    const all = Sheets.Spreadsheets.Values.batchGet(config.sheet, { ranges: months.map(t => range(t.title)), valueRenderOption: "UNFORMATTED_VALUE", dateTimeRenderOption: "SERIAL_NUMBER" }).valueRanges;
    out.tabs = months.map((t, i) => ({ name: t.title.trim(), month: monthOf(t.title), rows: all[i].values ?? [] }));
  } catch (error) { out.error = explain(error); out.gone = /permission|not found|권한|찾을 수 없/i.test(String((error && error.message) ?? error)); }
  return out;
}
/** The 070 number of each extension, for the board (#402). They stand in no sheet and not in this public code, so the owner pastes them once. */
function savePhones(text) {
  const lines = String(text).split("\n").map(l => l.trim()).filter(Boolean), found = lines.map(l => l.match(/^(\d{3,4})\D+(070)\D?(\d{4})\D?(\d{4})$/)), bad = found.findIndex(m => !m);
  if (!lines.length) throw new Error("저장할 번호가 없습니다.");
  if (bad >= 0) throw new Error(`${bad + 1}번째 줄을 읽지 못해 아무것도 저장하지 않았습니다. ‘1000 070-0000-0000’처럼 적어 주세요.`);
  const phones = Object.fromEntries(found.map(m => [m[1], m.slice(2).join("-")]));
  save("phones", phones);
  return Object.keys(phones).length;
}

function change(id, edit) {
  return locked(() => {
    const items = loadItems() ?? [], x = items.find(x => x.i === id);
    if (!x) return false;
    edit(x);
    saveItems(items);
    return true;
  });
}
/** Reading stops the reminders. It is not the same as finishing the work. */
const read = x => { if (x.s == null) x.s = Date.now(); };
function see(id) { return change(id, read); }
function finish(id, done) { return change(id, x => { read(x); if (done) x.d = Date.now(); else delete x.d; }); }

/**
 * What the installation still lacks, in the order it is done. Changes and sends nothing, and repeats no words from the sheet.
 * Running it in the editor also makes Google ask for the permissions.
 */
function setupCheck() {
  const out = [];
  const step = (name, fix, work) => {
    let ok = false, why = "";
    try { ok = !!work(); } catch (error) { why = explain(error); }
    out.push({ name, ok, fix: ok ? "" : why || fix, bad: !!why });
  };
  const config = load("config"), devices = load("devices", []), trouble = troubleNow();
  step("설정 파일", "설치 화면의 ‘설정 복사’를 다시 붙여 넣고 새 버전으로 배포하세요.", () => { if (typeof Sheets === "undefined") throw new Error("Sheets is not defined"); return true; });
  step("알림 암호 계산", "설치 화면의 코드를 다시 복사해 주세요.", () => publicKey(scalar(random(32))).length === 65);
  step("웹 앱 배포", "배포 → 새 배포 → 웹 앱으로 배포한 주소에서 이 화면을 여세요.", () => /\/exec$/.test(props().getProperty("app") ?? ""));
  step("이 휴대폰 등록", "알림을 받을 휴대폰에서 ‘이 휴대폰에서 알림 받기’를 누르세요.", () => { if (trouble && !trouble.old) throw new Error(trouble.text); return devices.length; });
  // An alert received by an earlier registration says nothing about the present one.
  const newest = devices[devices.length - 1], taken = newest && newest.last && newest.last.code >= 200 && newest.last.code < 300;
  step("시험 알림 수신", taken ? "알림 서버까지는 갔습니다. 휴대폰에 온 알림을 누르세요. 온 알림이 없으면 다시 등록하지 말고, 휴대폰 설정 → 애플리케이션 → 알림을 켠 브라우저 → 알림이 켜져 있는지 보세요."
    : "‘시험 알림 보내기’를 누르고 휴대폰에 온 알림을 누르세요.", () => load("receipts", []).some(r => !newest || r.s >= newest.at));
  step("시트 연결", "담당 부서의 허락을 받은 뒤 ‘시트 연결’에서 주소를 넣으세요.", () => {
    if (!config) return false;
    const rows = readSheet(config, policyNow()).rows;
    if (!rows.length) throw new Error("시트에서 요청을 찾지 못했습니다. ‘시트 다시 연결’에서 제목 줄과 열을 확인하세요.");
    return true;
  });
  step("자동 확인", "시트를 연결하면 켜집니다. 이미 연결했으면 다시 시작해 주세요.", () => config && triggers("tick").length);
  return out;
}

function inspect(link, gid, row) {
  const part = pattern => (String(link).match(pattern) ?? [])[1];
  const sheet = part(/\/spreadsheets\/d\/([\w-]{20,})/);
  if (!sheet) throw new Error("구글 시트의 주소를 붙여 넣어 주세요");
  const list = tabs(sheet), wanted = gid ?? Number(part(/[#&?]gid=(\d+)/) ?? NaN);
  const now = monthAt(Date.now());
  // An address shared from a phone names no tab: then this month's, or the latest one before it.
  const latest = list.filter(t => monthOf(t.title) && monthOf(t.title) <= now).sort((a, b) => monthOf(b.title) - monthOf(a.title))[0];
  const tab = list.find(t => t.sheetId === wanted) ?? latest ?? list[0], values = table(sheet, tab.title);
  const found = guess(row == null ? values : [values[row] ?? []]), at = row ?? found.row;
  return { sheet, gid: tab.sheetId, tabs: list.map(t => ({ gid: t.sheetId, name: t.title })), row: at,
    headers: [...new Set((values[at] ?? []).map(h => String(h).trim()).filter(Boolean))], cols: found.cols, month: monthOf(tab.title) > 0, count: Math.max(0, values.length - at - 1) };
}
/** Starts watching. What is already in the sheet raises no alert, except a request that was still unread before. */
function start({ sheet, gid, row, cols }) {
  return locked(() => {
    const old = load("config"), policy = policyNow(), now = Date.now(), plan = c => JSON.stringify([c.sheet, c.gid, c.month ?? 0, c.row, FIELDS.map(f => c.cols[f.id])]);
    const all = tabs(sheet), tab = all.find(t => t.sheetId === gid), columns = { ...cols }, before = loadItems();
    if (RUNNING.test(squash(columns.key))) delete columns.key;
    const config = { sheet, gid, row, cols: columns, known: all.map(t => t.sheetId), month: tab ? monthOf(tab.title) : 0 };
    const kept = props().getProperty("tabs");
    props().deleteProperty("tabs");
    let found;
    try { found = readSheet(config, policy); } catch (error) { if (kept) props().setProperty("tabs", kept); throw error; }
    // Connected again: what was read, finished or still unread stays so, and what is not known yet is not news.
    const known = before && old && old.sheet === sheet ? before : null;
    let { items, added } = compare(known, found.rows, now, policy, newId);
    if (known && plan(old) === plan(config)) items = before; // only paused: what came meanwhile is still news
    else items.filter(x => added.includes(x.i)).forEach(x => { x.s = now; delete x.t; });
    saveItems(items);
    save("config", config);
    if (found.good) save("tabs", found.good.map(t => t.sheetId));
    save("health", { ok: now, sync: now, fails: 0 });
    triggers("tick").forEach(t => ScriptApp.deleteTrigger(t));
    ScriptApp.newTrigger("tick").timeBased().everyMinutes(1).create();
    return items.filter(x => x.s && !x.g).length;
  });
}
function stop() {
  triggers("tick").forEach(t => ScriptApp.deleteTrigger(t));
}
function setPolicy(p) {
  const number = (v, low, high) => { if (!Number.isInteger(v) || v < low || v > high) throw new Error("숫자를 확인해 주세요"); return v; };
  const words = list => list.map(w => String(w).trim()).filter(Boolean);
  const next = { start: number(p.start, 0, 1438), end: number(p.end, 1, 1439), every: number(p.every, 1, 240), max: number(p.max, 1, 30),
    urgentEvery: number(p.urgentEvery, 1, 240), urgentMax: number(p.urgentMax, 1, 30), urgentAnytime: !!p.urgentAnytime, newAnytime: !!p.newAnytime, daily: !!p.daily,
    preview: !!p.preview, previewWords: words(p.previewWords ?? []).slice(0, 100),
    days: [...new Set(p.days)].map(d => number(d, 0, 6)), off: words(p.off).filter(d => /^\d{4}-\d\d-\d\d$/.test(d)),
    doneWords: words(p.doneWords), urgentWords: words(p.urgentWords) };
  if (next.start >= next.end || !next.days.length) throw new Error("근무시간과 요일을 확인해 주세요");
  save("policy", next);
}

function register(text) {
  const d = JSON.parse(Utilities.newBlob(signed(unweb(text))).getDataAsString());
  if (!PUSH_HOSTS.test(d.endpoint)) throw new Error("이 브라우저가 준 알림 주소는 올바르지 않습니다. Chrome에서 이 화면을 열어 등록해 주세요.");
  if (unweb(d.auth).length !== 16) throw new Error("알림 등록 정보가 올바르지 않습니다");
  decodePoint(unweb(d.p256dh));
  locked(() => {
    // A page left open or opened again from the history still carries the old registration.
    if (load("gone", []).includes(idOf(d.endpoint))) throw new Error("이미 만료된 등록입니다. 설정에서 ‘이 휴대폰에서 알림 받기’부터 한 번 다시 눌러 주세요.");
    const others = load("devices", []).filter(x => x.endpoint !== d.endpoint && x.endpoint !== d.was); // was: what this phone just gave up
    save("devices", [...others, { endpoint: d.endpoint, p256dh: d.p256dh, auth: d.auth, at: Date.now() }].slice(-5));
    props().deleteProperty("pushTrouble");
  });
}
function forget(id) {
  locked(() => save("devices", load("devices", []).filter(d => idOf(d.endpoint) !== id)));
}
function phoneLink() {
  const key = locked(() => web(publicKey(vapid()))); // two first calls at once would make two keys
  return `${SITE}#key=${key}&app=${encodeURIComponent(props().getProperty("app") ?? "")}&gone=${load("gone", []).join(",")}`;
}
function test() {
  locked(() => {
    if (!load("devices", []).length) throw new Error("보낼 수 있는 휴대폰이 없습니다. 먼저 이 휴대폰을 등록해 주세요.");
    if (!push({ k: "test" })) throw new Error(load("pushTrouble").text);
  });
}
/** Proof that an alert arrived: when it was sent and when the phone got it. */
function receipt(s, g) {
  const sentAt = Number(s), got = Number(g), now = Date.now();
  if (!(sentAt > now - 7 * DAY && sentAt <= now + MIN && Math.abs(got - sentAt) < 7 * DAY)) return;
  const list = load("receipts", []).filter(x => x.s !== sentAt);
  save("receipts", [...list, { s: sentAt, g: got, o: now }].slice(-20));
}
