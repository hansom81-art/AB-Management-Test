// A candidate, not installed anywhere: keeps the video archive in one private sheet that this script made itself (docs/video-archive-sheet.md).
// Only the owner can open the web app (appsscript.json: MYSELF), and every call checks it again, in case it was deployed for more people
// by mistake. Nothing here asks anything of the internet and no trigger is made. Names ending in _ cannot be called from the page.
// One document is one row: its key, a mark that is new after every change, and its JSON cut into cells.
const TABS = ["영상", "분석"], CELL = 24000, WIDTH = 62; // A cell holds 50,000 characters. Counted in whole letters, of which some are two.
const KEY = /^(yt-[\w-]{11}|(?:web|held)-[0-9a-f]{16})(\/[0-9a-f]{64})?$/;
const LAST = "BJ"; // The name of column 62.
const kept_ = name => PropertiesService.getScriptProperties().getProperty(name);

/** Run once in the editor by the owner. Makes the one private sheet. Running it again changes nothing. */
function setup() {
  if (kept_("sheet")) return "이미 준비되어 있습니다.";
  const email = Session.getEffectiveUser().getEmail();
  if (!email) throw new Error("Google 계정을 확인하지 못했습니다. 권한을 허용한 뒤 다시 실행해 주세요.");
  const made = Sheets.Spreadsheets.create({ properties: { title: "BCH 영상 보관함 (비공개)", timeZone: "Asia/Seoul", locale: "ko_KR" }, sheets: TABS.map((title, sheetId) => (
    { properties: { sheetId, title, gridProperties: { rowCount: 1000, columnCount: WIDTH, frozenRowCount: 1 } } })) });
  Sheets.Spreadsheets.Values.batchUpdate({ valueInputOption: "RAW", data: TABS.map(title => (
    { range: `'${title}'!A1`, values: [["이름", "표시", "내용 (앱이 씁니다. 직접 고치지 마세요)"]] })) }, made.spreadsheetId);
  PropertiesService.getScriptProperties().setProperty("owner", email.toLowerCase());
  PropertiesService.getScriptProperties().setProperty("sheet", made.spreadsheetId); // last: a setup that stopped half way is not used
  return "준비했습니다. 내 드라이브의 ‘BCH 영상 보관함 (비공개)’에서 확인하세요.";
}
function doGet() {
  return HtmlService.createHtmlOutput(PAGE).setTitle("영상 지식 보관함").addMetaTag("viewport", "width=device-width, initial-scale=1");
}

/** Runs one request alone, for the owner only. The page gets a short code, never Google's own words, which can name the sheet. */
function only_(work) {
  const owner = kept_("owner"), same = user => user.getEmail().toLowerCase() === owner;
  if (!owner || !same(Session.getActiveUser()) || !same(Session.getEffectiveUser())) return JSON.stringify({ error: "refused" });
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) return JSON.stringify({ error: "busy" });
  try { return JSON.stringify(work(kept_("sheet"))); } catch (error) {
    return JSON.stringify({ error: (error && error.code_) || (error instanceof TypeError ? "internal" : "offline") }); // TypeError: records of another shape.
  } finally { lock.releaseLock(); }
}
const stop_ = code => { throw Object.assign(new Error(code), { code_: code }); };
const tab_ = key => (key.includes("/") ? 1 : 0);
const values_ = (id, ranges) => Sheets.Spreadsheets.Values.batchGet(id, { ranges }).valueRanges.map(v => v.values || []);

/** Where every document is: key -> { row, rev }. A sheet that somebody changed by hand so that this is unclear is not used. */
function index_(id) {
  const all = new Map();
  values_(id, TABS.map(t => `'${t}'!A2:B`)).forEach((rows, tab) => rows.forEach((r, n) => {
    if (!r.length) return;
    const key = String(r[0]), rev = String(r[1] || "");
    if (!KEY.test(key) || !rev || tab_(key) !== tab || all.has(key)) stop_("sheet");
    all.set(key, { row: n + 2, rev });
  }));
  return all;
}
const doc_ = r => ({ key: String(r[0]), rev: String(r[1]), text: r.slice(2).join("") });
const mark_ = all => Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, [...all].map(([k, v]) => k + v.rev).join("\n"), Utilities.Charset.UTF_8));

/** The documents with these keys. Those that are not there are left out. */
const docs_ = (id, all, keys) => {
  const there = keys.filter(k => all.has(k));
  return there.length ? values_(id, there.map(k => `'${TABS[tab_(k)]}'!A${all.get(k).row}:${LAST}${all.get(k).row}`)).map(rows => doc_(rows[0])) : [];
};
function bchRead(text) {
  return only_(id => ({ docs: docs_(id, index_(id), JSON.parse(text).slice(0, 200)) }));
}

/** One stretch of a tab, from a row on. mark: what the sheet was at the first stretch; if it changed since, the page begins again. */
function bchPage(tab, from, mark) {
  return only_(id => {
    const all = index_(id), now = mark_(all), docs = [], step = tab ? 20 : 200;
    if (mark && mark !== now) return { changed: true };
    const end = Math.max(1, ...[...all].filter(([k]) => tab_(k) === tab).map(([, v]) => v.row));
    let at = from, size = 0;
    for (; at <= end && size < 3e6; at += step) {
      for (const r of values_(id, [`'${TABS[tab]}'!A${at}:${LAST}${Math.min(at + step - 1, end)}`])[0]) if (r.length) { docs.push(doc_(r)); size += docs[docs.length - 1].text.length; }
    }
    return { mark: now, docs, next: at <= end ? at : null };
  });
}

// What must hold after every change, whatever page asks for it: the rules of ../firebase/firestore.rules, and what those cannot work out.
// The page keeps the same rules and says why, so only a request that did not come from it is refused here.
// Who wrote a review, and whether a person watched the video, cannot be known here. Nor can a change made in the sheet by hand be stopped.
const must_ = (ok, code = "internal") => ok || stop_(code);
const has_ = (d, names) => must_(d && typeof d === "object" && !Array.isArray(d) && Object.keys(d).every(k => names.includes(k)));
const hash_ = text => Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text, Utilities.Charset.UTF_8).map(b => (b & 255).toString(16).padStart(2, "0")).join("");
/** The name of an analysis, as fingerprint() in ../firebase/web/model.js. */
const sorted_ = v => Array.isArray(v) ? `[${v.map(sorted_).join(", ")}]` : v && typeof v === "object"
  ? `{${Object.keys(v).sort().map(k => `${JSON.stringify(k)}: ${sorted_(v[k])}`).join(", ")}}` : JSON.stringify(v);
const name_ = ({ analyzed_at, url, ...same }) => hash_(sorted_(same));
const parsed_ = (text, code) => { try { return JSON.parse(text); } catch (error) { return stop_(code); } };

// Apps Script has no URL or URLSearchParams, so what identify() in ../firebase/web/model.js takes from them is spelled out here.
const YOUTUBE = /^(?:(?:www\.|m\.|music\.)?youtube\.com|(?:www\.)?youtube-nocookie\.com)$/;
// One letter as escaped bytes, or as much of a broken one as a browser turns into a single "\ufffd".
const LETTER = /%(?:(?:C[2-9A-F]|D[0-9A-F])(?:%[89AB][0-9A-F])?|E0(?:%[AB][0-9A-F](?:%[89AB][0-9A-F])?)?|ED(?:%[89][0-9A-F](?:%[89AB][0-9A-F])?)?|E[1-9A-CEF](?:%[89AB][0-9A-F]){0,2}|F0(?:%[9AB][0-9A-F](?:%[89AB][0-9A-F]){0,2})?|F[1-3](?:%[89AB][0-9A-F]){0,3}|F4(?:%8[0-9A-F](?:%[89AB][0-9A-F]){0,2})?|[0-9A-F]{2})/gi;
const plain_ = text => text.replace(/\+/g, " ").replace(/[\ud800-\udfff]/gu, "\ufffd").replace(LETTER, s => { try { return decodeURIComponent(s); } catch (error) { return "\ufffd"; } });
const query_ = text => text.split("&").filter(Boolean).map(s => { const [k, ...v] = s.split("="); return [plain_(k), plain_(v.join("="))]; });
const escaped_ = text => encodeURIComponent(text).replace(/[!'()*]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`).replace(/%20/g, "+");

/** The name of the video or page at this address, as identify(). null: not an address that it takes. */
function named_(address) {
  const text = String(address).trim(), m = /^https?:\/\/([^/?#]*)([^?#]*)(?:\?([^#]*))?/i.exec(text);
  if (!m || /[\s\\]/.test(text)) return null;
  const host = m[1].replace(/:\d*$/, "").toLowerCase(), path = m[2].replace(/^\/+|\/+$/g, "").split("/"), query = query_(m[3] || "");
  if (host === "youtu.be" || YOUTUBE.test(host)) {
    const code = host === "youtu.be" ? path[0] : ["watch", ""].includes(path[0]) ? (query.filter(([k]) => k === "v").pop() || [])[1]
      : ["shorts", "live", "embed", "v"].includes(path[0]) ? path[1] : null;
    return /^[\w-]{11}$/.test(code || "") ? `yt-${code}` : null;
  }
  const order = (a, b) => a < b ? -1 : a > b ? 1 : 0, port = Number((/:(\d+)$/.exec(m[1]) || [])[1] || 80);
  const keep = query.filter(([k]) => !/^(?:utm_.*|fbclid|gclid|si|feature)$/i.test(k)).sort((a, b) => order(a[0], b[0]) || order(a[1], b[1]));
  const asked = keep.map(pair => pair.map(escaped_).join("=")).join("&");
  return `web-${hash_(`//${host}${[80, 443].includes(port) ? "" : `:${port}`}${m[2] || "/"}${asked && `?${asked}`}`).slice(0, 16)}`;
}

function video_(id, d, old) {
  has_(d, ["url", "duration", "added", "edit", "latest", "card"]);
  must_(typeof d.added === "string" && d.card && Array.isArray(d.card.order) && d.card.made);
  if (id.startsWith("held-")) must_(d.url === null);
  else must_(typeof d.url === "string" && (id.startsWith("yt-") ? d.url === `https://www.youtube.com/watch?v=${id.slice(3)}`
    : /^https?:\/\//.test(d.url) && id === `web-${hash_(d.url.slice(d.url.indexOf(":") + 1)).slice(0, 16)}`));
  // Analyses are only ever added at the end, so an older one cannot become the newest again.
  if (old) must_(d.url === old.url && d.added === old.added && old.card.order.every((h, n) => h === d.card.order[n]));
}

/** latest: the newest analysis before this change, if the video was there. */
function analysis_(key, d, old, video, latest) {
  const [id, hash] = key.split("/"), r = d.review;
  has_(d, ["body", "observed", "review"]);
  if (old) {
    must_(name_(parsed_(old.body, "sheet")) === hash, "sheet"); // Changed by hand: not what was analysed.
    must_(d.body === old.body && d.observed === old.observed && (r || !old.review));
  }
  const body = parsed_(d.body, "internal");
  must_(body && Array.isArray(body.parts) && body.parts.length && name_(body) === hash && (body.url === null || named_(body.url) === id)); // null: held without one, it may have got its video later.
  if (!video.url) must_(hash.startsWith(id.slice(5)));
  must_(d.observed === body.parts.every(p => Boolean(p.content.basis.frames || p.content.basis.audio)));
  if (r === null || old && JSON.stringify(r) === JSON.stringify(old.review)) return;
  has_(r, ["schema", "video", "analysis", "reviewer", "reviewed_at", "decision", "notes", "plain", "use", "claims"]);
  must_(r.schema === "video-review/1" && typeof r.reviewer === "string" && r.reviewer.trim() && Array.isArray(r.claims) && ["approved", "rejected"].includes(r.decision));
  // A backup brings a new analysis with its review, perhaps with newer ones, so only a review of one that was here is held to the newest.
  must_(r.video === id && r.analysis === hash && (!old || latest === hash), "stale");
  if (r.decision === "approved") {
    must_(video.url, "no_url");
    must_(d.observed && !r.reviewer.includes("원본 미열람"), "no_original"); // The words of ../exchange.py and ../desk.py.
  }
  for (const c of r.claims) {
    const [part, n] = String(c.id).split("-").map(Number);
    must_(c.id === `${part}-${n}` && body.parts[part] && n < body.parts[part].content.claims.length && ["supported", "disputed", "unverified"].includes(c.check));
    must_(c.source === null ? c.check === "unverified" : /^https?:\/\/[^\s\\]+$/i.test(String(c.source).trim()), "no_source");
  }
}

/** Stops before anything is written. left: the keys that there will be. */
function guard_(id, all, left, writes) {
  const keys = Object.keys(writes), put = keys.filter(k => writes[k] !== null), next = {}, old = {}, of = {}, recount = [];
  put.forEach(k => { next[k] = JSON.parse(writes[k]); });
  const load = list => docs_(id, all, list).forEach(d => { old[d.key] = parsed_(d.text, "sheet"); });
  load(put);
  for (const k of left) if (tab_(k)) { const [v, h] = k.split("/"); (of[v] = of[v] || []).push(h); }
  const touched = new Set(keys.filter(tab_).map(k => k.split("/")[0]));
  for (const v of touched) must_(v in writes); // The list's copy changes together with what it is a copy of.
  for (const k of put.filter(x => !tab_(x))) {
    video_(k, next[k], old[k]);
    if (!old[k] || touched.has(k) || next[k].latest !== old[k].latest || JSON.stringify(next[k].card) !== JSON.stringify(old[k].card)) recount.push(k);
  }
  for (const k of put.filter(tab_)) { const v = k.split("/")[0]; analysis_(k, next[k], old[k], next[v], old[v] && old[v].latest); }
  // The list shows the video's own copy of its state, which must say what the reviews say, as seen() in ../firebase/web/model.js.
  load(recount.flatMap(v => (of[v] || []).map(h => `${v}/${h}`)).filter(k => !(k in next)));
  for (const v of recount) {
    const { latest, card: { order, made }, url } = next[v], there = of[v] || [];
    must_(order.length === there.length && new Set(order).size === order.length && order.every(h => there.includes(h)) && latest === (order[order.length - 1] || null));
    const said = order.map(h => { const { review } = next[`${v}/${h}`] || old[`${v}/${h}`]; return review ? review.decision : "pending"; }).reverse();
    const at = Math.max(said.indexOf("approved"), 0);
    must_(made.state === (!url ? "held" : said[at] || "waiting") && made.newer === (at ? said[0] : null));
  }
}

/** reads: { key: the mark it had, or "" for none }. writes: { key: JSON, or null to delete }. All of it or nothing. */
function bchWrite(text) {
  return only_(id => {
    const { reads, writes } = JSON.parse(text), all = index_(id), rev = Utilities.getUuid(), keys = Object.keys(writes);
    if (Object.keys(reads).some(k => reads[k] !== (all.has(k) ? all.get(k).rev : ""))) return { changed: true };
    const cells = key => {
      const kind = JSON.parse(writes[key]), parts = writes[key].match(/[^]{1,24000}/gu);
      if (!kind || typeof kind !== "object" || Array.isArray(kind)) stop_("internal");
      if (parts.length > WIDTH - 2) stop_("too_large");
      // Words, never a formula. The empty cells clear what a longer version left behind.
      return { values: Array.from({ length: WIDTH }, (_, n) => { const s = [key, rev, ...parts][n]; return s === undefined ? {} : { userEnteredValue: { stringValue: s } }; }) };
    };
    const gone = keys.filter(k => writes[k] === null && all.has(k)), put = keys.filter(k => writes[k] !== null), left = new Set([...all.keys(), ...put]);
    gone.forEach(k => left.delete(k));
    // An analysis without its video would stay in the sheet without ever being seen again.
    if (!keys.every(k => KEY.test(k)) || [...left].some(k => tab_(k) && !left.has(k.split("/")[0]))) stop_("internal");
    guard_(id, all, left, writes);
    const requests = [], fields = "userEnteredValue";
    for (const k of put.filter(x => all.has(x))) {
      const { row } = all.get(k);
      requests.push({ updateCells: { range: { sheetId: tab_(k), startRowIndex: row - 1, endRowIndex: row, startColumnIndex: 0, endColumnIndex: WIDTH }, rows: [cells(k)], fields } });
    }
    TABS.forEach((_, sheetId) => {
      const rows = put.filter(k => !all.has(k) && tab_(k) === sheetId).map(cells), out = gone.filter(k => tab_(k) === sheetId).map(k => all.get(k).row).sort((a, b) => b - a);
      if (rows.length) requests.push({ appendCells: { sheetId, rows, fields } });
      if (out.length) requests.push({ appendDimension: { sheetId, dimension: "ROWS", length: out.length } }); // Google refuses to delete a tab's last empty row.
      for (const row of out) requests.push({ deleteDimension: { range: { sheetId, dimension: "ROWS", startIndex: row - 1, endIndex: row } } });
    });
    if (!requests.length) return { ok: true };
    let failed = null;
    try { Sheets.Spreadsheets.batchUpdate({ requests }, id); } catch (error) { failed = error; } // The answer may be lost after the work is done.
    const after = index_(id);
    if (put.every(k => after.has(k) && after.get(k).rev === rev) && gone.every(k => !after.has(k))) return { ok: true };
    return stop_(failed ? "offline" : "busy");
  });
}
