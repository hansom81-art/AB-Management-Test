// The page of the private web app: the same calendar as the public trial, with the records in the sheet.
const call = (name, ...args) => new Promise((done, fail) => {
  const late = setTimeout(() => fail(new Error("응답이 없습니다")), 45000);
  google.script.run.withSuccessHandler(text => { clearTimeout(late); done(JSON.parse(text)); }).withFailureHandler(error => { clearTimeout(late); fail(error); })[name](...args);
});
const view = document.getElementById("view"), state = document.getElementById("state");
let calendar = null, stamp = "", ahead = 0, busy = false, turn = 0;
const store = { events: new Map(), odd: [], me: null, team: [], now: () => seoul(Date.now() + ahead),
  async save(op) {
    if (!navigator.onLine) return { ok: false, why: "인터넷에 연결되어 있지 않아 저장하지 않았습니다. 입력은 그대로 있습니다. 연결된 뒤 다시 눌러 주세요." };
    turn++; // an older reading that arrives later is not used
    const done = await call("planSave", JSON.stringify(op));
    if (done.all) use(done.all);
    return done;
  } };
function use(all) {
  ahead = all.now - Date.now();
  if (all.same) return false;
  stamp = all.stamp;
  Object.assign(store, replay(all.ops), { me: all.me, team: all.team });
  return true;
}
const said = (text, bad) => { state.textContent = text; state.className = bad ? "notice" : "soft"; };
async function look() {
  if (busy) return;
  busy = true;
  const mine = turn;
  try {
    const all = await call("planRead", stamp);
    if (mine === turn) {
      const fresh = use(all);
      if (!calendar) view.replaceChildren(calendar = planner({ store }));
      else if (fresh) calendar.refresh("새 내용을 받았습니다.");
      said(`${store.me.name} · 마지막 확인 ${store.now().slice(11)} · 20초마다 확인`);
    }
  } catch (error) {
    // Refused: what was shown before must not stay on the screen.
    if (/승인된 팀원만/.test(error.message)) { calendar = null; stamp = ""; view.replaceChildren(); said("승인된 팀원만 볼 수 있습니다. 이 화면을 연 Google 계정을 확인해 주세요.", true); } else said(`${navigator.onLine ? error.message : "인터넷에 연결되어 있지 않습니다."} ${calendar ? "아래는 마지막으로 받은 내용입니다." : ""}`, true);
  } finally { busy = false; }
}
document.getElementById("again").addEventListener("click", look);
addEventListener("online", look);
document.addEventListener("visibilitychange", () => { if (!document.hidden) look(); });
setInterval(() => { if (!document.hidden) look(); }, 20000);
look();
