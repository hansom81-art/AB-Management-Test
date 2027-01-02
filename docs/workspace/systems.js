// The work systems: opens the owner's own ledger, artifact and sheet. This public app holds no real address (#264).
// The addresses are kept in this browser only and sent nowhere. Other apps on the same github.io address could read them,
// so nothing is kept but the addresses, and whether the ledger could lately be shown inside (#360): Google and Claude still decide who may open them.
import { fill, framed } from "./ledgerview.js";
import { el, soft } from "./ui.js";

const KEEP = "ab-workspace.links";
/**
 * To add a system, add an entry. A link needs the one host it may lead to and the shape of its path.
 * `stored`: the address is kept and can be changed or removed, but no button opens it (#394).
 * `page`: the part of the script to open. `door`: the alerts already keep this address on the phone (alert/door.js), so nothing has to be registered there (#271).
 */
export const SYSTEMS = [
  { id: "requests", name: "업무 협조 관리", text: "현황은 업무 대장에서 보고, 고칠 때는 원본 시트를 엽니다. 업무 대장은 화면을 닫아도 Google에서 자동으로 확인합니다.", links: [
    { id: "ledger", name: "업무 대장 (자동 확인)", what: "업무 요청 웹 앱", host: "script.google.com", path: /^\/(?:a\/macros\/[\w.-]+|macros(?:\/u\/\d+)?)\/s\/[\w-]+\/exec$/, page: "?v=ledger", door: true },
    { id: "dashboard", name: "관리 대시보드 (Claude)", what: "Claude 아티팩트", stored: true, host: "claude.ai", path: /^\/(?:[\w-]+\/)*artifacts?\/[\w-]{8,}\/?$/ },
    { id: "sheet", name: "원본 업무 시트 (Google Sheets)", what: "Google Sheets", host: "docs.google.com",
      path: /^\/(?:a\/[\w.-]+\/)?spreadsheets\/(?:u\/\d+\/)?d\/[\w-]{20,}(?:\/(?:edit|view|htmlview|preview)?)?$/ }] },
];

/** The private shared schedule (#274): the owner's own web app, prototypes/shared-schedule. Registered on the page plan/. */
export const PLAN = { id: "schedule", to: "plan/#add=", name: "실제 공동 일정", text: "승인된 팀원이 함께 쓰는 비공개 일정입니다. 본인의 Google 계정으로만 열립니다.", links: [
  { id: "plan", name: "공동 일정 열기", what: "공동 일정 웹 앱", host: "script.google.com", path: SYSTEMS[0].links[0].path }] };

/** The owner's private work records by day (#281): prototypes/work-records. Registered on the page records/. */
export const RECORDS = { id: "records", to: "#mine=", name: "실제 개인 업무자료", text: "본인의 Google 계정으로만 열리는 비공개 자료입니다.", links: [
  { id: "days", name: "개인 업무자료 열기", what: "개인 업무자료 웹 앱", host: "script.google.com", path: SYSTEMS[0].links[0].path }] };

/** The address to open, or null when it does not lead to this link's own service. */
export function check(link, text) {
  let url;
  try { url = new URL(String(text).trim()); } catch { return null; }
  const good = url.protocol === "https:" && url.hostname === link.host && !url.port && !url.username && !url.password && link.path.test(url.pathname);
  return !good ? null : link.page ? url.origin + url.pathname + link.page : url.href;
}
/** Finds each link's address in a pasted message, in any order. Two different addresses for one link are left to the person. */
export function find(system, text) {
  const parts = String(text).split(/[\s<>"'()[\]]+|(?=https:)/).map(p => p.replace(/[.,;]+$/, ""));
  const out = {};
  for (const link of system.links) {
    const all = [...new Set(parts.map(p => check(link, p)).filter(Boolean))];
    if (all.length === 1) out[link.id] = all[0];
  }
  return out;
}

/**
 * The addresses of this device belong to its owner (#364). After somebody else signed in on staff/, they are kept but neither shown nor opened,
 * until the owner signs in there again.
 */
const OTHER = "ab-workspace.other";
export const lent = () => { try { return localStorage.getItem(OTHER) === "1"; } catch { return false; } };
export async function lend(on) {
  try {
    if (!on) return localStorage.removeItem(OTHER);
    if (localStorage.getItem(KEEP)) return localStorage.setItem(OTHER, "1"); // at once, before anybody can go to the other screen
    if (await self.requestDoor?.get()) localStorage.setItem(OTHER, "1");
  } catch { /* nothing is kept here either */ }
}
const lentCard = name => el("section", { class: "panel system", "aria-label": name }, el("h3", {}, name),
  el("p", { class: "notice" }, "이 기기에서 다른 직원 계정이 로그인해서 이 기기의 주인이 등록한 링크를 숨겼습니다. 지우지 않았으며, 주인이 직원 화면에 로그인하면 다시 나옵니다."),
  el("a", { class: "button", href: "staff/" }, "직원 화면 열기"));

// What was kept is checked again each time, because another app on this address could have changed it.
function load(system) {
  let all = {};
  try { all = lent() ? {} : JSON.parse(localStorage.getItem(KEEP))?.[system.id] ?? {}; } catch { /* unreadable: shown as not set */ }
  return Object.fromEntries(system.links.map(l => [l.id, check(l, all[l.id] ?? "")]));
}
/**
 * The owner's request app for every device, so a new one needs no registering (#402). Anybody can read it here, and Google still opens it to the owner's account only.
 * Empty until the owner agrees to that and gives it.
 */
const OWNER_APP = "";
/** The owner's request app: as registered here, as this phone's alerts remember it, or as the app itself knows it. Null when none does. */
export async function requestApp() {
  if (lent()) return null;
  const [system] = SYSTEMS, link = system.links.find(l => l.door);
  const found = load(system)[link.id] ?? check(link, await self.requestDoor?.get().catch(() => null)) ?? check(link, OWNER_APP);
  return found && found.slice(0, -link.page.length);
}
/** The owner's Claude artifact, exactly as registered. Kept, never opened from here: claude.ai shows its chat beside it, and no official address without that is known (#394). */
export const boardApp = () => load(SYSTEMS[0]).dashboard;
// Links sent before #394 carry a Claude artifact path in the fragment. They are still taken. Never import account links,
// spreadsheets, tokens or a user-supplied hostname from them. Manual choices and staff isolation win.
const artifactPath = /^(?:(?:public|code)\/)?artifacts?\/[A-Za-z0-9_-]{8,128}\/?$/;
export function receiveBoard(hash) {
  if (!hash.startsWith("#board=")) return null;
  if (lent()) return "다른 직원이 로그인한 기기에서는 대장을 변경할 수 없습니다.";
  const path = hash.slice(7);
  if (!artifactPath.test(path)) return "배포 주소가 올바르지 않습니다. 보낸 사람에게 새 배포 링크를 요청하세요.";
  const system = SYSTEMS[0], target = system.links.find(l => l.id === "dashboard");
  const board = check(target, "https:" + "//" + target.host + "/" + path);
  if (!board) return "아티팩트 주소를 확인해 주세요.";
  const saved = load(system);
  if (saved.dashboard) return new URL(saved.dashboard).pathname === "/" + path ? "" :
    "기존 대장을 유지했습니다. 다른 대장으로 바꾸려면 업무일지·프로젝트에서 링크를 수정하세요.";
  return save(system, { ...saved, dashboard: board }) && boardApp() === board
    ? "" : "이 브라우저에서 연결을 저장할 수 없습니다. 일반 창에서 배포 링크를 열어 주세요.";
}

/** The ledger alone (#358): Google's page of it. */
const ledgerApp = async () => { const app = await requestApp(); return app && app + SYSTEMS[0].links.find(l => l.door).page; };
export const planApp = () => load(PLAN).plan;
/** The owner's records, opened at one day. */
export const recordApp = day => { const found = load(RECORDS).days; return found && `${found.split(/[?#]/)[0]}?d=${day}`; };

/** Links the person named (#274). Any https address: the screen shows its host, and the list is checked each time it is read. */
export function checkMore(name, text) {
  let url;
  try { url = new URL(String(text).trim()); } catch { return null; }
  const called = String(name).trim();
  return url.protocol === "https:" && !url.username && !url.password && called && called.length <= 40 ? { name: called, url: url.href } : null;
}
export function loadMore() {
  try {
    const list = lent() ? [] : JSON.parse(localStorage.getItem(KEEP))?.more;
    return Array.isArray(list) ? list.map(l => checkMore(l?.name ?? "", l?.url ?? "")).filter(Boolean) : [];
  } catch { return []; }
}
export function saveMore(list) {
  if (lent()) return false;
  try {
    let all = {};
    try { all = JSON.parse(localStorage.getItem(KEEP)) ?? {}; } catch { /* unreadable: replaced */ }
    const { more: _, ...others } = all, next = list.length ? { ...others, more: list } : others;
    if (Object.keys(next).length) localStorage.setItem(KEEP, JSON.stringify(next));
    else localStorage.removeItem(KEEP);
    return true;
  } catch { return false; }
}
function save(system, links) {
  if (lent()) return false;
  try {
    let all = {};
    try { all = JSON.parse(localStorage.getItem(KEEP)) ?? {}; } catch { /* unreadable: replaced */ }
    const kept = Object.fromEntries(Object.entries(links).filter(([, url]) => url));
    const { [system.id]: _, ...others } = all, next = Object.keys(kept).length ? { ...others, [system.id]: kept } : others;
    if (Object.keys(next).length) localStorage.setItem(KEEP, JSON.stringify(next));
    else localStorage.removeItem(KEEP);
    return true;
  } catch { return false; }
}

/**
 * What the owner set once for every device (#364): fills in what this device does not know. An address registered here by hand stays as it is.
 * Null takes back what came this way, when the owner signs out.
 */
const SHARED = { ledger: SYSTEMS[0], dashboard: SYSTEMS[0], sheet: SYSTEMS[0], plan: PLAN, days: RECORDS };
export function adopt(given) {
  try {
    let all = {};
    try { all = JSON.parse(localStorage.getItem(KEEP)) ?? {}; } catch { /* unreadable: replaced */ }
    const before = all.gate ?? {}, gate = {};
    for (const [id, system] of Object.entries(SHARED)) {
      const now = all[system.id]?.[id], next = given && check(system.links.find(l => l.id === id), given[id] ?? "");
      if (now && now !== before[id]) continue;
      const { [id]: _, ...others } = all[system.id] ?? {}, links = next ? { ...others, [id]: next } : others;
      if (next) gate[id] = next;
      if (Object.keys(links).length) all[system.id] = links; else delete all[system.id];
    }
    if (Object.keys(gate).length) all.gate = gate; else delete all.gate;
    if (Object.keys(all).length) localStorage.setItem(KEEP, JSON.stringify(all)); else localStorage.removeItem(KEEP);
  } catch { /* storage refused: the links are still on the staff screen */ }
}

/** The ledger at the top of 업무현황 (#277). The button fills this window with it (#362), from the start (#394). Where it does not come, the reason stands here, and the full screen has the way on. */
function live(patience = 15000) {
  const box = el("section", { class: "panel live", "aria-label": "업무 대장", hidden: "" }), said = el("p", { class: "soft", role: "status" });
  let frame = null, timer = 0;
  box.set = url => {
    if (url === (frame?.src ?? null)) return;
    clearTimeout(timer);
    box.classList.remove("shown"); box.hidden = !url; frame = null; box.replaceChildren();
    if (!url) return;
    frame = framed(url, () => { clearTimeout(timer); box.classList.add("shown"); said.textContent = ""; said.hidden = true; });
    said.hidden = false; said.textContent = "업무 대장을 불러오는 중입니다.";
    timer = setTimeout(() => said.replaceChildren("이 화면 안에 업무 대장을 표시하지 못했습니다. 업무 요청 코드가 이전 버전이거나, Google에 로그인하지 않았거나, 브라우저가 다른 사이트의 쿠키를 막은 경우입니다. 위 버튼을 누르면 다시 시도하거나 Google에서 로그인할 수 있습니다. ",
      el("a", { href: "alert/#update" }, "코드 바꾸는 방법")), patience);
    box.append(el("h3", {}, "업무 대장"), el("a", { class: "button", href: "#ledger" }, "업무 대장 크게 열기"), said, frame);
  };
  return box;
}

/**
 * Google's ledger where this device knows it (#360). Otherwise why it cannot open here, and how the address gets here once (#358, #394).
 * Going back from the ledger leads to the screen it was opened from (`up`). `given`: what a link from the owner's other device brought.
 */
export function connect(up = { href: "#home", name: "홈" }, given = null) {
  const [system] = SYSTEMS, box = el("section", { class: "panel system connect", "aria-label": "업무 대장 연결" }, soft("업무 대장을 여는 중입니다."));
  ledgerApp().then(url => {
    if (!box.isConnected) return; // the person went to another screen
    if (lent()) return box.replaceWith(lentCard("업무 대장"));
    const said = el("p", { class: "soft", role: "status" });
    /** The ledger's address in a text, unless it is another of the owner's web apps: those have addresses of the same shape. */
    const read = text => { const { ledger } = find(system, text), app = ledger?.split("?")[0]; return [planApp(), load(RECORDS).days].some(o => o && o.split(/[?#]/)[0] === app) ? { other: true } : { ledger }; };
    const keep = ledger => { // the other addresses of this device stay
      if (save(system, { ...load(system), ledger })) fill(box, ledger, up);
      else said.textContent = "이 브라우저가 저장을 막아 등록하지 못했습니다. 비공개 창이 아닌지 확인해 주세요.";
    };
    const press = (text, does, more = {}) => { const b = el("button", { type: "button", ...more }, text); b.addEventListener("click", does); return b; };
    const sent = given === null ? null : read(given).ledger;
    if (url && (!sent || sent === url)) return fill(box, url, up);
    // Anybody could make such a link, so an address this device does not know waits for one press.
    if (sent) return box.replaceChildren(el("h3", {}, url ? "이 기기에는 다른 대장이 연결되어 있습니다" : "이 기기에서 업무 대장 열기"),
      el("p", {}, `본인의 다른 기기에서 보낸 링크가 맞을 때만 ${url ? "바꾸세요" : "누르세요"}. ${url ? "" : "다음부터는 홈에서 한 번 누르면 바로 열립니다."}`),
      el("div", { class: "bar" }, url ? press("쓰던 대장 열기", () => fill(box, url, up), { class: "main" }) : null, press(url ? "받은 대장으로 바꾸고 열기" : "저장하고 대장 열기", () => keep(sent), url ? {} : { class: "main" })), said);
    const paste = el("textarea", { rows: "3", autocomplete: "off", autocapitalize: "off", spellcheck: "false", placeholder: "주소가 들어 있는 글을 그대로 붙여 넣으세요" });
    const form = el("form", { class: "links-form", novalidate: "" }, el("label", {}, "업무 요청 웹 앱 주소", paste), el("div", { class: "bar" }, el("button", { type: "submit" }, "저장하고 대장 열기")));
    form.addEventListener("submit", event => {
      event.preventDefault();
      const { ledger, other } = read(paste.value);
      if (ledger) return keep(ledger);
      said.textContent = other ? "공동 일정이나 개인 업무자료의 주소입니다. 업무 요청의 주소를 넣어 주세요."
        : `${find(system, paste.value).dashboard ? "Claude 대장의 주소는 대화창과 함께 열려 여기서 쓰지 않습니다." : "주소를 찾지 못했습니다."} script.google.com으로 시작하고 /exec가 들어 있는 주소 하나를 넣어 주세요.`;
      paste.focus();
    });
    if (given !== null) said.textContent = "받은 링크에서 업무 대장의 주소를 찾지 못했습니다. 보낸 기기에서 다시 보내 주세요.";
    box.replaceChildren(el("h3", {}, "이 기기에서는 아직 업무 대장을 열 수 없습니다"),
      el("p", {}, "대장의 주소는 비공개인데 이 앱은 누구나 여는 공개 페이지라서, 주소를 앱에 넣어 둘 수 없습니다. 계정으로 로그인해 저절로 연결하는 기능은 아직 열리지 않았습니다."),
      ...(load(system).dashboard ? [el("p", {}, "이 기기에는 Claude 대장의 주소만 있습니다. 그 주소는 claude.ai의 대화창과 함께 열리므로 지우지 않고 보관만 합니다.")] : []),
      el("p", {}, "지금 여는 방법: 대장이 열리는 휴대폰의 홈에서 ‘내 다른 기기로 대장 보내기’를 누르고, 그 링크를 이 기기에서 여세요. 한 번 누르면 대장이 열립니다."),
      said, el("details", { class: "history" }, el("summary", {}, "주소를 직접 넣기"), el("div", { class: "body" }, form)));
  });
  return box;
}

/** One link that hands addresses to another device. What follows the # is never sent to a server, and nothing is kept there until the person presses save (#334). */
const handover = (system, links) => `${new URL(system.to ?? "#add=", import.meta.url.replace(/[^/]*$/, ""))}${encodeURIComponent(Object.values(links).filter(Boolean).join("\n"))}`;
/** The ledger for the owner's other devices (#394): its address and no other. Opened there, it leads straight to the ledger. Null where this device does not know it, or where every device does. */
export async function ledgerLink() { const ledger = OWNER_APP ? null : await ledgerApp(); return ledger && handover({ to: "#ledger=" }, { ledger }); }
/** The text of such a link, or null for any other place in the app. */
export function handed(hash, key = "add") {
  if (!hash.startsWith(`#${key}=`)) return null;
  try { return decodeURIComponent(hash.slice(key.length + 2)); } catch { return ""; }
}

export function card(system, tell = () => {}, given = null) {
  if (lent()) return lentCard(system.name);
  const box = el("section", { class: "panel system", "aria-label": system.name });
  const said = el("p", { class: "soft", role: "status" });
  let known = {}; // what this phone's alerts remember, or the app itself

  function show(message = "", focus = false) {
    const saved = load(system), links = Object.fromEntries(system.links.map(l => [l.id, saved[l.id] ?? known[l.id] ?? null])), open = system.links.filter(l => !l.stored), missing = open.filter(l => !links[l.id]);
    const set = el("button", { type: "button" }, Object.values(saved).some(Boolean) ? "링크 수정·삭제" : "링크 등록");
    set.addEventListener("click", () => edit(saved));
    // The addresses are private, so the person hands them to their other device. Pasting that text there registers all of them.
    const send = el("button", { type: "button" }, "다른 기기로 주소 보내기");
    send.addEventListener("click", async () => {
      const text = system.links.filter(l => links[l.id]).map(l => `${l.name}: ${links[l.id]}`).join("\n")
        + `\n\n다른 기기에서 이 링크를 열고 저장을 누르면 한 번에 등록됩니다.\n${handover(system, links)}`;
      try {
        if (navigator.share) await navigator.share({ text });
        else await navigator.clipboard.writeText(text);
        said.textContent = `${navigator.share ? "보냈습니다" : "복사했습니다"}. 다른 기기에서 맨 아래 링크를 열고 ‘저장’을 누르세요. 글을 ‘링크 등록’에 붙여 넣어도 됩니다. 본인에게만 보내세요.`;
      } catch (error) { if (error.name !== "AbortError") said.textContent = "보내지 못했습니다. 버튼을 다시 눌러 주세요."; }
    });
    said.textContent = message;
    tell(links);
    box.replaceChildren(el("h3", {}, system.name), soft(system.text),
      el("div", { class: "launch" }, open.map(l => (links[l.id]
        // The ledger opens inside this app, and goes to its own address by itself where it cannot be shown (#362).
        ? el("a", { class: "button", ...(l.id === "ledger" ? { href: "#ledger" } : { href: links[l.id], target: "_blank", rel: "noopener noreferrer" }) }, l.name)
        : el("button", { type: "button", disabled: "" }, l.name)))),
      ...(missing.length ? [el("p", { class: "notice" }, `이 기기에 등록하지 않은 링크: ${missing.map(l => l.name).join(", ")}. 아래 버튼에서 한 번 등록하면 바로 열 수 있습니다.${links.ledger === null
        ? " 업무 대장은 알림을 받는 휴대폰의 이 화면에서 ‘다른 기기로 주소 보내기’로 받은 글이나, 업무 요청 화면을 연 창의 주소를 붙여 넣으면 됩니다." : ""}`)] : []),
      set, ...(missing.length < open.length ? [send] : []),
      ...(system.links.some(l => l.stored && links[l.id]) ? [soft("Claude 대장의 주소도 이 기기에 그대로 보관되어 있습니다. 대화창과 함께 열리므로 여는 버튼은 두지 않습니다.")] : []), said);
    if (focus) set.focus();
  }

  function edit(links, message = "") {
    const plain = { autocomplete: "off", autocapitalize: "off", spellcheck: "false" };
    const paste = el("textarea", { ...plain, rows: "3", placeholder: "주소가 들어 있는 글을 그대로 붙여 넣으세요" });
    const fields = system.links.map(l => {
      const input = el("input", { ...plain, type: "text", inputmode: "url", "data-link": l.id }), wrong = el("p", { class: "wrong", id: `wrong-${l.id}`, hidden: "" });
      input.setAttribute("aria-describedby", wrong.id);
      input.value = links[l.id] ?? "";
      const clear = el("button", { type: "button", class: "danger", "aria-label": `${l.name} 주소 지우기` }, "지우기");
      clear.addEventListener("click", () => { input.value = ""; input.focus(); });
      return { l, input, wrong, row: el("div", { class: "field" }, el("label", {}, l.name, input), clear, wrong) };
    });
    paste.addEventListener("input", () => {
      const found = find(system, paste.value);
      for (const { l, input, wrong } of fields) if (found[l.id]) { input.value = found[l.id]; wrong.hidden = true; }
      const names = system.links.filter(l => found[l.id]).map(l => l.name);
      said.textContent = names.length ? `찾은 주소: ${names.join(", ")}. 저장을 누르세요.` : paste.value.trim() ? "쓸 수 있는 주소를 찾지 못했습니다." : "";
    });
    const cancel = el("button", { type: "button" }, "취소");
    cancel.addEventListener("click", () => show("", true));
    const form = el("form", { class: "links-form", novalidate: "" }, el("label", {}, "주소를 한 번에 붙여 넣기", paste), fields.map(f => f.row),
      el("p", { class: "soft" }, "칸을 비우고 저장하면 그 링크가 삭제됩니다."),
      el("div", { class: "bar" }, el("button", { type: "submit", class: "main" }, "저장"), cancel));
    form.addEventListener("submit", event => {
      event.preventDefault();
      const next = {};
      let first = null;
      for (const { l, input, wrong } of fields) {
        const text = input.value.trim();
        next[l.id] = text ? check(l, text) : null;
        const bad = Boolean(text) && !next[l.id];
        wrong.hidden = !bad;
        wrong.textContent = bad ? `${l.what} 주소가 아닙니다. ${l.host}의 https 주소를 넣어 주세요.` : "";
        input.setAttribute("aria-invalid", String(bad));
        if (bad) first ??= input;
      }
      if (first) { said.textContent = "저장하지 않았습니다. 주소를 확인해 주세요."; return first.focus(); }
      if (!save(system, next)) { said.textContent = "이 브라우저가 저장을 막아 등록하지 못했습니다. 비공개 창이 아닌지 확인해 주세요."; return; }
      show(Object.values(next).some(Boolean) ? "이 기기에 저장했습니다." : "이 기기에서 링크를 지웠습니다.", true);
    });
    said.textContent = message;
    box.replaceChildren(el("h3", {}, system.name), form, said);
    (message ? form.querySelector(".main") : paste).focus();
  }
  show();
  if (given !== null) {
    const saved = load(system), found = find(system, given), some = system.links.filter(l => found[l.id]), fresh = some.filter(l => found[l.id] !== saved[l.id]);
    const names = list => list.map(l => l.name).join(", "), over = fresh.filter(l => saved[l.id]);
    if (fresh.length) edit({ ...saved, ...found }, `받은 주소: ${names(fresh)}.${over.length ? ` 이 기기에 있던 ${names(over)} 주소가 바뀝니다.` : ""} 본인이 연 링크가 맞으면 저장을 누르세요. 아니면 취소를 누르세요.`);
    else show(some.length ? "받은 주소는 이 기기에 이미 등록되어 있습니다." : "받은 링크에서 쓸 수 있는 주소를 찾지 못했습니다.", true);
  }
  Promise.resolve(self.requestDoor?.get()).catch(() => null).then(app => {
    known = Object.fromEntries(system.links.filter(l => l.door).map(l => [l.id, check(l, app) ?? check(l, OWNER_APP)]));
    if (Object.values(known).some(Boolean) && !box.querySelector("form")) show(said.textContent);
  }); // unreadable: it can still be registered by hand
  return box;
}

export const systems = (given = null) => { const ledger = live(); return [ledger, ...SYSTEMS.map(s => card(s, s.id === "requests" ? links => ledger.set(links.ledger) : undefined, s.id === "requests" ? given : null)),
  el("p", { class: "soft" }, "링크는 이 기기의 이 브라우저에만 저장되고 어디로도 보내지 않습니다. 열 때는 원래의 Google·Claude 로그인과 공유 권한이 그대로 적용됩니다."),
  el("p", { class: "soft" }, "같은 주소(github.io)를 쓰는 다른 앱도 저장된 링크를 읽을 수 있습니다. 여럿이 쓰는 PC에는 등록하지 말고, 비밀번호나 업무 내용은 넣지 마세요.")]; };
