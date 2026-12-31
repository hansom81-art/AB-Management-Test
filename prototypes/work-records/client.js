// The page of the owner's private web app: the same screen as the public trial, with the records in the private sheet.
const call = (name, ...args) => new Promise((done, fail) => {
  const late = setTimeout(() => fail(new Error("응답이 없습니다")), 45000);
  google.script.run.withSuccessHandler(text => { clearTimeout(late); done(JSON.parse(text)); }).withFailureHandler(error => { clearTimeout(late); fail(error); })[name](...args);
});
const view = document.getElementById("view"), state = document.getElementById("state");
let screen = null, stamp = "", ahead = 0, busy = false, turn = 0;
const store = { days: new Map(), odd: [], since: "", today: () => seoul(Date.now() + ahead).slice(0, 10),
  async save(fix) {
    if (!navigator.onLine) return { ok: false, why: "인터넷에 연결되어 있지 않아 저장하지 않았습니다. 입력은 그대로 있습니다. 연결된 뒤 다시 눌러 주세요." };
    turn++; // an older reading that arrives later is not used
    const done = await call("recordSave", JSON.stringify(fix));
    if (done.all) use(done.all);
    return done;
  } };
function use(all) {
  ahead = all.now - Date.now();
  const ran = document.getElementById("runs"), line = runLine(all.runs, all.now);
  Object.assign(ran, { textContent: line.text, className: line.bad ? "notice" : "soft", hidden: false });
  if (all.same) return false;
  stamp = all.stamp;
  Object.assign(store, replayDays(all.ops, all.real), { since: all.since, marks: all.plan.marks });
  document.getElementById("name").textContent = all.name;
  document.getElementById("mode").textContent = all.real ? "본인만 보는 비공개 자료입니다." : "시험 중: 지어낸 자료만 받습니다. 직장의 승인을 받은 뒤 시트의 ‘설정’ 탭에서 바꿉니다.";
  const plan = document.getElementById("plan");
  plan.textContent = all.plan.why;
  plan.hidden = !all.plan.why;
  return true;
}
const said = (text, bad) => { state.textContent = text; state.className = bad ? "notice" : "soft"; };
async function look() {
  if (busy) return;
  busy = true;
  const mine = turn;
  try {
    const all = await call("recordRead", stamp);
    if (mine === turn) {
      const fresh = use(all);
      if (!screen) view.replaceChildren(screen = recorder({ store, start: START }));
      else if (fresh) screen.refresh();
      said(`마지막 확인 ${seoul(Date.now() + ahead).slice(11)} · 1분마다 확인`);
    }
  } catch (error) {
    // Refused: what was shown before must not stay on the screen.
    if (/본인만|접근할 수 없습니다/.test(error.message)) { screen = null; stamp = ""; view.replaceChildren(); document.getElementById("mode").textContent = ""; for (const id of ["plan", "runs"]) document.getElementById(id).hidden = true; }
    said(`${navigator.onLine ? error.message : "인터넷에 연결되어 있지 않습니다."} ${screen ? "아래는 마지막으로 받은 내용입니다." : ""}`, true);
  } finally { busy = false; }
}
document.getElementById("again").addEventListener("click", look);
addEventListener("online", look);
document.addEventListener("visibilitychange", () => { if (!document.hidden) look(); });
setInterval(() => { if (!document.hidden) look(); }, 60000);
look();
