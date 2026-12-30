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
    return JSON.stringify({ error: (error && error.code_) || "offline" });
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
function bchRead(text) {
  return only_(id => {
    const all = index_(id), there = JSON.parse(text).slice(0, 200).filter(k => all.has(k));
    if (!there.length) return { docs: [] };
    return { docs: values_(id, there.map(k => `'${TABS[tab_(k)]}'!A${all.get(k).row}:${LAST}${all.get(k).row}`)).map(rows => doc_(rows[0])) };
  });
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
