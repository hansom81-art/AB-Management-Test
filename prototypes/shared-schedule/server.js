// The private shared schedule (docs/shared-schedule.md). Runs as the person who opened it, so Google itself refuses the sheet
// to anyone it is not shared with. The team list is a second check. Names ending in _ cannot be called from the page.
const LOG = "기록", TEAM = "팀원", GUIDE = "GPT 안내";
const NO = "승인된 팀원만 볼 수 있습니다. 이 화면을 연 Google 계정을 확인해 주세요.";
const book_ = () => PropertiesService.getScriptProperties().getProperty("sheet");

/** Run once in the editor by the owner. Makes the one private sheet. Running it again changes nothing. */
function setup() {
  if (book_()) return "이미 준비되어 있습니다.";
  const text = { userEnteredFormat: { numberFormat: { type: "TEXT" } } }, email = Session.getEffectiveUser().getEmail();
  const made = Sheets.Spreadsheets.create({ properties: { title: "AB 공동 일정 (비공개)", timeZone: "Asia/Seoul", locale: "ko_KR" }, sheets: [LOG, TEAM, GUIDE].map((title, sheetId) => (
    { properties: { sheetId, title, gridProperties: { rowCount: 1000, columnCount: 16, frozenRowCount: 1 } } })) });
  const id = made.spreadsheetId;
  Sheets.Spreadsheets.batchUpdate({ requests: [
    // Kept as text: a date typed by a person or by GPT is not turned into a number.
    ...[0, 1].map(sheetId => ({ repeatCell: { range: { sheetId }, cell: text, fields: "userEnteredFormat.numberFormat" } })),
    ...[{ sheetId: 0, startRowIndex: 0, endRowIndex: 1 }, { sheetId: 1 }, { sheetId: 2 }].map(range => ({ addProtectedRange: { protectedRange: { range, warningOnly: false, editors: { users: [email] } } } })),
  ] }, id);
  Sheets.Spreadsheets.Values.batchUpdate({ valueInputOption: "RAW", data: [
    { range: `'${LOG}'!A1`, values: [Object.values(PLAN_COLUMNS)] },
    { range: `'${TEAM}'!A1`, values: [["계정", "이름", "역할"], [email, "관리자", "관리자"]] },
    { range: `'${GUIDE}'!A1`, values: MANUAL.trim().split("\n").map(line => [line]) },
  ] }, id);
  PropertiesService.getScriptProperties().setProperty("sheet", id); // last: a setup that stopped half way is not used
  return "준비했습니다. 내 드라이브의 ‘AB 공동 일정 (비공개)’에서 확인하세요.";
}
function doGet() {
  return HtmlService.createHtmlOutput(PAGE).setTitle("AB 공동 일정").addMetaTag("viewport", "width=device-width, initial-scale=1");
}

/** Everything the caller may see, or an error that says nothing about the sheet. */
function read_() {
  const id = book_();
  if (!id) throw new Error("아직 준비되지 않았습니다. 관리자가 setup을 한 번 실행해야 합니다.");
  const email = Session.getActiveUser().getEmail().toLowerCase();
  let rows, people;
  try {
    [rows, people] = Sheets.Spreadsheets.Values.batchGet(id, { ranges: [`'${LOG}'!A:P`, `'${TEAM}'!A:C`] }).valueRanges.map(v => v.values || []);
  } catch (error) {
    if (/permission|not have access|403|not found|404/i.test(String(error && error.message))) throw new Error(NO);
    throw new Error("일정을 읽지 못했습니다. 잠시 뒤 다시 시도합니다.");
  }
  const team = people.slice(1).map(r => ({ email: String(r[0] || "").trim().toLowerCase(), name: String(r[1] || "").trim(), role: String(r[2] || "").trim() === "관리자" ? "admin" : "member" })).filter(p => p.email && p.name);
  const mine = team.filter(p => p.email === email);
  if (!email || mine.length !== 1) throw new Error(NO);
  if (new Set(team.map(p => p.name)).size !== team.length) throw new Error("팀원 탭에 같은 이름이 있습니다. 이름을 서로 다르게 적어 주세요.");
  const ops = opsOf(rows);
  return { ops, me: { name: mine[0].name, role: mine[0].role }, team: team.map(p => p.name) };
}
const stamp_ = got => Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, JSON.stringify(got), Utilities.Charset.UTF_8));
const answer_ = got => ({ ...got, stamp: stamp_(got), now: Date.now() });

/** For the page. With the stamp it already has, an unchanged schedule is not sent again. */
function planRead(stamp) {
  const all = answer_(read_());
  return JSON.stringify(stamp === all.stamp ? { same: true, now: all.now } : all);
}
/** Adds one record. ok only after it was read back from the sheet and is part of the schedule. */
function planSave(text) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) return JSON.stringify({ ok: false, why: "다른 사람이 저장하는 중입니다. 잠시 뒤 다시 눌러 주세요." });
  try {
    const sent = JSON.parse(text), before = read_(), op = {};
    const known = () => ({ ok: true, all: answer_(read_()) });
    if (before.ops.some(o => o.id === sent.id)) {
      const kept = replay(before.ops);
      return JSON.stringify(kept.odd.some(o => o.id === sent.id) ? { ok: false, why: "앞의 요청이 반영되지 않았습니다. 최신 내용을 확인하고 다시 고쳐 주세요.", all: answer_(before) } : known());
    }
    for (const k of ["id", "event", "act", "base", ...PLAN_FIELDS]) op[k] = String(sent[k] ?? "");
    // Who, when and how are never taken from the page.
    Object.assign(op, { at: new Date().toISOString(), by: before.me.name, via: "app" });
    const { events } = replay(before.ops), target = events.get(op.event);
    if (op.act !== "add" && target && !mayChange(target, before.me)) return JSON.stringify({ ok: false, code: "no", why: "등록한 사람, 담당자, 관리자만 고칠 수 있습니다." });
    const done = judge(events, op);
    if (!done.event) return JSON.stringify({ ok: false, code: done.code, why: done.why, field: done.field, all: answer_(before) });
    // RAW: "=1+1" stays words and is never a formula.
    try { Sheets.Spreadsheets.Values.append({ values: [rowOf({ ...op, ...tidyOf_(op, done.event) })] }, book_(), `'${LOG}'!A1`, { valueInputOption: "RAW", insertDataOption: "INSERT_ROWS" }); } catch (error) {
      if (/permission|403/i.test(String(error && error.message))) return JSON.stringify({ ok: false, code: "no", why: "이 계정에는 일정에 쓰는 권한이 없습니다." });
      return JSON.stringify({ ok: false, why: "저장되었는지 확인하지 못했습니다. 입력은 그대로 있습니다. 다시 눌러도 두 번 등록되지 않습니다." });
    }
    const after = read_(), result = replay(after.ops);
    const good = after.ops.some(o => o.id === op.id) && !result.odd.some(o => o.id === op.id);
    return JSON.stringify(good ? { ok: true, all: answer_(after) } : { ok: false, code: "late", why: "거의 동시에 다른 기록이 들어와 반영되지 않았습니다. 최신 내용을 확인하고 다시 고쳐 주세요.", all: answer_(after) });
  } finally { lock.releaseLock(); }
}
/** What is written is what was judged. A deletion keeps only the title, for people who read the sheet. */
const tidyOf_ = (op, event) => (op.act === "drop" ? { ...Object.fromEntries(PLAN_FIELDS.map(f => [f, ""])), title: event.title } : Object.fromEntries(PLAN_FIELDS.map(f => [f, event[f]])));
