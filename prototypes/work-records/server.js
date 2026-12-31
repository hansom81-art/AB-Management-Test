// The owner's private work records by day (docs/work-records.md). Only the owner can open the web app (appsscript.json: MYSELF),
// and the server checks it again, in case it was deployed for more people by mistake. Names ending in _ cannot be called from the page.
const LOG = "기록", SETTINGS = "설정", GUIDE = "GPT 안내", RUNS = "실행 확인";
const NO = "본인만 볼 수 있습니다. 이 화면을 연 Google 계정을 확인해 주세요.";
const kept_ = name => PropertiesService.getScriptProperties().getProperty(name);
const SET = { name: "화면 이름", real: "실제 자료 허용", since: "매일 수집 시작일", plan: "공동 일정 시트 주소" };

/** Run once in the editor by the owner. Makes the one private sheet. Running it again changes nothing. */
function setup() {
  if (kept_("sheet")) return "이미 준비되어 있습니다.";
  const email = Session.getEffectiveUser().getEmail();
  if (!email) throw new Error("Google 계정을 확인하지 못했습니다. 권한을 허용한 뒤 다시 실행해 주세요.");
  const made = Sheets.Spreadsheets.create({ properties: { title: "AB 개인 업무자료 (비공개)", timeZone: "Asia/Seoul", locale: "ko_KR" }, sheets: [LOG, SETTINGS, GUIDE].map((title, sheetId) => (
    { properties: { sheetId, title, gridProperties: { rowCount: 1000, columnCount: 5, frozenRowCount: 1 } } })) });
  const id = made.spreadsheetId;
  // Kept as text: a date typed by a person or by GPT is not turned into a number.
  Sheets.Spreadsheets.batchUpdate({ requests: [0, 1].map(sheetId => ({ repeatCell: { range: { sheetId }, cell: { userEnteredFormat: { numberFormat: { type: "TEXT" } } }, fields: "userEnteredFormat.numberFormat" } })) }, id);
  Sheets.Spreadsheets.Values.batchUpdate({ valueInputOption: "RAW", data: [
    { range: `'${LOG}'!A1`, values: [Object.values(REC_COLUMNS)] },
    { range: `'${SETTINGS}'!A1`, values: [["설정", "값", "설명"], [SET.name, "개인 업무자료", "화면 맨 위에 나오는 이름. GPT에게 바꿔 달라고 해도 됩니다"],
      [SET.real, "아니오", "직장의 승인을 받은 뒤 본인이 직접 ‘예’로 바꿉니다. GPT는 바꾸지 않습니다"], [SET.since, "", "매일 수집을 시작한 날(예: 2026-12-28). 적으면 빠진 날을 알려 줍니다"], [SET.plan, "", "‘AB 공동 일정 (비공개)’ 시트의 주소. 적으면 확정된 일정을 자동으로 등록합니다. 팀원도 그 일정을 봅니다"]] },
    { range: `'${GUIDE}'!A1`, values: MANUAL.trim().split("\n").map(line => [line]) },
  ] }, id);
  ScriptApp.newTrigger("sync").timeBased().everyMinutes(10).create(); // schedules follow while nobody has the page open
  PropertiesService.getScriptProperties().setProperty("owner", email.toLowerCase());
  PropertiesService.getScriptProperties().setProperty("sheet", id); // last: a setup that stopped half way is not used
  return "준비했습니다. 내 드라이브의 ‘AB 개인 업무자료 (비공개)’에서 확인하세요.";
}
function doGet(e) {
  // The day comes from the address, so only a day is put into the page.
  const asked = String((e && e.parameter && e.parameter.d) || "");
  return HtmlService.createHtmlOutput(PAGE.replace("/*START*/", /^(\d{4}-\d\d-\d\d|todo)$/.test(asked) ? asked : "")).setTitle("AB 개인 업무자료").addMetaTag("viewport", "width=device-width, initial-scale=1");
}

/** timer: started by Google for the owner, with nobody at the page. It gives nothing back. */
function read_(timer) {
  const id = kept_("sheet"), email = (timer ? Session.getEffectiveUser() : Session.getActiveUser()).getEmail().toLowerCase();
  if (!id) throw new Error("아직 준비되지 않았습니다. 편집기에서 setup을 한 번 실행해야 합니다.");
  if (!email || email !== kept_("owner")) throw new Error(NO);
  let rows, settings;
  try {
    [rows, settings] = Sheets.Spreadsheets.Values.batchGet(id, { ranges: [`'${LOG}'!A:E`, `'${SETTINGS}'!A:B`] }).valueRanges.map(v => v.values || []);
  } catch (error) {
    if (/permission|not have access|403|not found|404/i.test(String(error && error.message))) throw new Error("비공개 시트에 접근할 수 없습니다. 시트를 지웠거나 권한이 바뀌었는지 확인해 주세요.");
    throw new Error("자료를 읽지 못했습니다. 잠시 뒤 다시 시도합니다.");
  }
  const set = name => { const row = settings.find(r => String(r[0] || "").trim() === name); return row ? String(row[1] || "").trim() : ""; };
  return { ops: recOps(rows), name: set(SET.name).slice(0, 40) || "개인 업무자료", real: set(SET.real) === "예", since: set(SET.since), planSheet: (/[\w-]{20,}/.exec(set(SET.plan)) || [""])[0], email };
}
const runs_ = () => Object.fromEntries(Object.keys(RUN_BY).map(by => [by, JSON.parse(kept_(`run_${by}`) || "null")]).filter(([, r]) => r));
/** Keeps how this run ended, and shows it in its own tab. It never stops the work it tells about. */
function note_(by, run) {
  try {
    const before = runs_()[by], now = runKept(before, run, new Date().toISOString());
    // An open page asks every minute: the same answer is written every ten minutes.
    if (by !== "timer" && before && !run.sent && ["end", "same", "ask", "skip"].every(k => before[k] === now[k]) && Date.parse(now.at) - Date.parse(before.at) < 600000) return;
    PropertiesService.getScriptProperties().setProperty(`run_${by}`, JSON.stringify(now));
    const id = kept_("sheet"), show = () => Sheets.Spreadsheets.Values.update({ values: runTable(runs_()) }, id, `'${RUNS}'!A1`, { valueInputOption: "RAW" });
    try { show(); } catch (error) { // the tab is not there yet
      Sheets.Spreadsheets.batchUpdate({ requests: [{ addSheet: { properties: { title: RUNS, gridProperties: { rowCount: 20, columnCount: 11, frozenRowCount: 1 } } } }] }, id);
      show();
    }
  } catch (error) { /* the next run tries again */ }
}
/**
 * Writes the settled schedules to the shared schedule (docs/shared-schedule.md): rows are only added, by its own rules, and read back.
 * What goes there is a title, a day, a time, a place and a name. Without that sheet's address nothing is sent anywhere.
 */
const CUT = "공동 일정에 연결하지 못했습니다. 일정은 아직 등록되지 않았습니다. 10분마다 다시 시도합니다.";
function follow_(all) {
  const wait = (why, end) => {
    const { marks } = planSync(replayDays(all.ops, all.real).days, [], "본인", new Date().toISOString());
    for (const k of Object.keys(marks)) if (marks[k][0] === "등록") marks[k] = ["대기", "아직 공동 달력에 넣지 않음"];
    return { marks, why, run: { end } };
  };
  if (!all.planSheet) return wait("", "off");
  try {
    const look = () => Sheets.Spreadsheets.Values.batchGet(all.planSheet, { ranges: ["'기록'!A:P", "'팀원'!A:C"] }).valueRanges.map(v => v.values || []);
    const [rows, team] = look(), me = team.slice(1).filter(r => String(r[0] || "").trim().toLowerCase() === all.email).map(r => String(r[1] || "").trim())[0];
    if (!me) return wait("공동 일정의 ‘팀원’ 탭에 본인이 없어 일정을 등록하지 못했습니다.", "team");
    const days = replayDays(all.ops, all.real).days, at = new Date().toISOString(), todo = planSync(days, opsOf(rows), me, at);
    const plans = plansFrom(days).plans, ended = marks => {
      const ask = Object.keys(marks).filter(k => marks[k][0] === "확인 필요").length, sent = todo.ops.length;
      const same = plans.filter(p => !todo.ops.some(o => o.event === p.id) && marks[p.from[0]][0] !== "확인 필요").length;
      return { marks, why: "", run: { end: sent ? "sent" : same ? "same" : "none", sent, same, ask, skip: all.real ? all.ops.filter(madeUp).length : 0 } };
    };
    if (!todo.ops.length) return ended(todo.marks);
    let lost = false;
    try { Sheets.Spreadsheets.Values.append({ values: todo.ops.map(rowOf) }, all.planSheet, "'기록'!A1", { valueInputOption: "RAW", insertDataOption: "INSERT_ROWS" }); } catch (error) { lost = true; }
    const after = planSync(days, opsOf(look()[0]), me, at); // also when the answer was lost: it may have been written
    if (!after.ops.length) return ended(after.marks);
    return lost ? wait(CUT, "cut") : wait("공동 일정에 저장된 것을 확인하지 못했습니다. 10분 안에 다시 시도합니다.", "unsure");
  } catch (error) { return wait(CUT, "cut"); }
}
/**
 * Every ten minutes, also when the page is closed. Google gives its timer's runs a triggerUid; without one a person pressed run.
 * A run that did not reach the shared schedule ends as an error, so that Google's list of executions does not call it completed (#373).
 */
function sync(e) {
  const by = e && e.triggerUid ? "timer" : "hand", lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) return note_(by, { end: "busy" });
  try {
    let all;
    try { all = read_(true); } catch (error) { note_(by, { end: "read" }); throw error; }
    const { run } = follow_(all);
    note_(by, run);
    if (runFailed(run.end)) throw new Error(RUN_ENDS[run.end]);
  } finally { lock.releaseLock(); }
}
/** What the page gets: neither the account nor the address of the shared sheet. */
function shown_(all, by) {
  const { planSheet, email, ...rest } = all, { run, ...plan } = follow_(all);
  note_(by, run);
  return answer_({ ...rest, plan });
}
const stamp_ = got => Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, JSON.stringify(got), Utilities.Charset.UTF_8));
const answer_ = got => ({ ...got, stamp: stamp_(got), now: Date.now(), runs: runs_() });

/** For the page. With the stamp it already has, unchanged records are not sent again. */
function recordRead(stamp) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) throw new Error("다른 저장이 진행 중입니다. 잠시 뒤 다시 확인합니다.");
  try {
    const all = shown_(read_(), "open");
    return JSON.stringify(stamp === all.stamp ? { same: true, now: all.now, runs: all.runs } : all);
  } finally { lock.releaseLock(); }
}
/** Adds one correction. ok only after it was read back from the sheet and was applied. */
function recordSave(text) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) return JSON.stringify({ ok: false, why: "다른 저장이 진행 중입니다. 잠시 뒤 다시 눌러 주세요." });
  try {
    const sent = JSON.parse(text), before = read_();
    const applied = all => { const bad = replayDays(all.ops, all.real).odd.find(o => o.id === sent.id); return JSON.stringify(bad ? { ok: false, why: bad.why, all: shown_(all, "save") } : { ok: true, all: shown_(all, "save") }); };
    if (before.ops.some(o => o.id === sent.id)) return applied(before);
    const body = { synthetic: !before.real, item: { key: String((sent.item || {}).key || "") } };
    if (sent.drop === true) body.drop = true; else body.set = sent.set || {};
    const op = { id: String(sent.id || ""), day: String(sent.day || ""), how: "fix", at: new Date().toISOString(), body: JSON.stringify(body) };
    // Tried first, so that what cannot be applied, private numbers included, is never written.
    const bad = replayDays([...before.ops, op], before.real).odd.find(o => o.id === op.id);
    if (bad) return JSON.stringify({ ok: false, why: bad.why, all: shown_(before, "save") });
    // RAW: "=1+1" stays words and is never a formula.
    try { Sheets.Spreadsheets.Values.append({ values: [recRow(op)] }, kept_("sheet"), `'${LOG}'!A1`, { valueInputOption: "RAW", insertDataOption: "INSERT_ROWS" }); } catch (error) {
      return JSON.stringify({ ok: false, why: "저장되었는지 확인하지 못했습니다. 입력은 그대로 있습니다. 다시 눌러도 두 번 저장되지 않습니다." });
    }
    const after = read_();
    return after.ops.some(o => o.id === op.id) ? applied(after) : JSON.stringify({ ok: false, why: "저장한 내용을 시트에서 찾지 못했습니다. 다시 눌러 주세요.", all: shown_(after, "save") });
  } finally { lock.releaseLock(); }
}
