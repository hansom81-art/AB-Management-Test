// The owner's ledger over the whole window, without leaving the page (#360, #394). Shared by AB WORKSPACE and the staff screen.
import { el } from "./ui.js";

/**
 * The ledger inside this page, by the way Google documents for it (setXFrameOptionsMode, #277). Google serves it and asks for the login; this page cannot read
 * what is in it. A refused frame looks like a loaded one from here, so it stays out of sight until the ledger says that it is shown: then `seen` is called.
 */
export function framed(url, seen) {
  const frame = el("iframe", { src: url, title: "업무 대장", tabindex: "-1", "aria-hidden": "true" });
  const within = source => { for (let w = source, i = 0; w && i < 5; w = w.parent, i++) { if (w === frame.contentWindow) return true; if (w === w.parent) return false; } return false; };
  const hear = event => {
    if (!frame.isConnected) return removeEventListener("message", hear); // the person went to another screen
    if (event.data?.ledger !== "shown" || !/^https:\/\/([\w-]+\.googleusercontent|script\.google)\.com$/.test(event.origin) || !within(event.source)) return;
    removeEventListener("message", hear);
    frame.removeAttribute("tabindex"); frame.removeAttribute("aria-hidden");
    refusals(0);
    seen();
  };
  addEventListener("message", hear);
  return frame;
}
/** How often in a row the ledger could not be shown inside. Given a number, keeps it; what is older than a day does not count. */
function refusals(set) {
  const key = "ab-workspace.frame";
  try {
    if (set === 0) localStorage.removeItem(key);
    else if (set) localStorage.setItem(key, JSON.stringify({ n: set, at: Date.now() }));
    else { const { n, at } = JSON.parse(localStorage.getItem(key)) ?? {}; return Math.abs(Date.now() - at) < 24 * 3600000 ? Number(n) || 0 : 0; }
  } catch { /* works without it */ }
  return 0;
}

/**
 * Google's own page puts a notice above the ledger, and this one is not that page. Nothing here covers or cuts that notice, and nobody is sent there without a press (#394).
 * Where the ledger does not come, the reason and the next step stand here. It is still listened for, so it shows when it comes late.
 * After two refusals in a row they stand here from the start, for a day. `up`: where the way back leads; `up.go` does it where an address cannot.
 */
export function fill(box, url, up, pressed = false) {
  const before = refusals(), known = before >= 2 && !pressed, run = box.run = {}, alive = () => box.isConnected && box.run === run && !box.classList.contains("shown");
  let timer = 0;
  const again = () => { if (alive()) fill(box, url, up, true); };
  const said = el("p", { role: "status" }, "업무 대장을 불러오는 중입니다."), bar = el("div", { class: "bar" }), waiting = el("div", { class: "waiting" }, said, bar);
  const button = (text, does, more = {}) => { const b = el("button", { type: "button", ...more }, text); b.addEventListener("click", does); return b; };
  // In this window, in place of this screen: going back leads to where the ledger was opened from.
  const direct = text => button(text, () => location.replace(url));
  const back = kind => { const a = el("a", { class: kind, href: up.href }, `‹ ${up.name}`); if (up.go) a.addEventListener("click", event => { event.preventDefault(); up.go(); }); return a; };
  function fail() {
    clearTimeout(timer);
    const off = !navigator.onLine;
    said.textContent = off ? "인터넷에 연결되어 있지 않아 업무 대장을 불러오지 못했습니다. 연결되면 저절로 다시 불러옵니다."
      : "업무 대장을 아직 표시하지 못했습니다. Google 로그인이 끝났거나, 권한이 없는 계정이거나, 브라우저가 다른 사이트의 쿠키를 막았거나, Google의 응답이 늦은 경우입니다. 이 화면에서는 어느 것인지 알 수 없습니다. ‘Google에서 로그인하고 열기’를 누르면 로그인을 확인할 수 있고, 그 화면 위에는 Google 안내문이 나옵니다.";
    bar.replaceChildren(button("다시 시도", again, { class: "main" }), ...(off ? [] : [direct("Google에서 로그인하고 열기")]), back("button"));
    return off;
  }
  const wait = ms => { clearTimeout(timer); timer = setTimeout(() => { if (alive() && !fail()) refusals(before + 1); }, ms); };
  const frame = framed(url, () => { clearTimeout(timer); box.classList.add("shown"); waiting.remove(); frame.focus(); });
  frame.addEventListener("load", () => { if (alive() && navigator.onLine && !known) wait(10000); }, { once: true }); // a refusal comes quickly, a sleeping script does not
  box.className = "whole";
  box.replaceChildren(back(up.go ? "up always" : "up"), waiting, frame);
  addEventListener("online", again, { once: true });
  addEventListener("pageshow", event => { if (event.persisted) again(); }, { once: true }); // back from Google's login
  if (!navigator.onLine || known) fail();
  else { bar.append(direct("기다리지 않고 Google에서 열기")); wait(20000); }
}
