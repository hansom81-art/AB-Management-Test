// DESIGN VAULT (#191): the user's final approved designs. The list is read from main each time it is opened, so there is
// no second copy here that could grow old. A picture is shown only after its bytes gave the registered SHA-256.
// Nothing else ever stands in for it: no older version, no draft, no picture that was not checked.
import { el, link } from "./dom.js";

const REPO = "hansom81-art/AB-Management-Test", RAW = `https://raw.githubusercontent.com/${REPO}/main/`;
const PROJECT = { nexus: "NEXUS", "ab-workspace": "AB WORKSPACE", bch: "BCH", common: "공통" };
const ASSET = { logo: "로고", "logo-set": "합본 로고", "home-layout": "첫 화면", overview: "운영 흐름 지도", "app-design": "앱 공통 디자인",
  "home-subtitle": "홈 부제", "team-abbreviation": "팀 약자", ui: "화면 디자인" };
const FILE = /^design\/approved\/[\w.-]+\.(png|jpe?g|webp)$/;
const EVIDENCE = new RegExp(`^https://github\\.com/${REPO}/(issues|pull)/\\d+(#issuecomment-\\d+)?$`);
const TYPE = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp" };
const $ = id => document.getElementById(id);
export const nameOf = i => `${PROJECT[i.project] ?? i.project} ${ASSET[i.asset] ?? i.asset}`;

/** One shelf for each asset: what is current, what came before, drafts, or that nothing was approved. */
export function shelves(items, wanted) {
  const all = new Map();
  for (const item of items) {
    const key = `${item.project}/${item.asset}`;
    if (!all.has(key)) all.set(key, { key, name: nameOf(item), project: item.project, now: null, before: [], drafts: [], missing: null });
    const shelf = all.get(key);
    if (item.state === "draft") shelf.drafts.push(item);
    else if (item.state === "superseded") shelf.before.unshift(item);
    else if (item.state === "approved" && !shelf.now) shelf.now = item;
    else throw new Error(`${key}: more than one current version`); // then nothing may be called current
  }
  for (const want of wanted) {
    const key = `${want.project}/${want.asset}`;
    if (!all.get(key)?.now) all.set(key, { key, name: nameOf(want), project: want.project, now: null, before: [], drafts: [], ...all.get(key), missing: want });
  }
  return [...all.values()];
}

/** What a file is, by its bytes alone. */
export function judge(items, sha) {
  const same = items.filter(i => i.sha256 === sha), now = same.filter(i => i.state === "approved");
  if (now.length) return { ok: true, text: `현재 승인본입니다: ${now.map(nameOf).join(", ")}` };
  if (same.some(i => i.state === "superseded")) return { ok: false, text: `이전 승인본입니다. 쓰지 마세요: ${same.map(nameOf).join(", ")}` };
  if (same.length) return { ok: false, text: "초안입니다. 승인되지 않았습니다." };
  return { ok: false, text: "승인본이 아닙니다. 모양이 같아 보여도 등록된 원본과 다른 파일입니다." };
}

export async function digest(bytes) {
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map(b => b.toString(16).padStart(2, "0")).join("");
}

async function read(path, options) {
  const reply = await fetch(RAW + path, { ...options, credentials: "omit", signal: AbortSignal.timeout(20e3) });
  if (!reply.ok) throw new Error(`HTTP ${reply.status}`);
  return reply;
}

export class Vault {
  constructor() {
    this.items = null;
    this.urls = [];
    this.turn = 0;
    const box = $("vault");
    $("open-vault").addEventListener("click", () => { box.showModal(); this.load(); });
    box.addEventListener("click", event => { if (event.target === box) box.close(); });
    box.addEventListener("close", () => this.clear());
    $("vault-file").addEventListener("change", event => this.check(event.target));
  }

  clear() {
    this.turn += 1; // whatever is still on its way is no longer wanted
    this.items = null;
    for (const url of this.urls.splice(0)) URL.revokeObjectURL(url);
    $("vault-list").replaceChildren();
    $("vault-verdict").textContent = "";
    $("vault-file").value = "";
    $("vault-file").disabled = true;
  }

  async load() {
    this.clear();
    const turn = this.turn;
    $("vault-note").textContent = "승인본 목록을 불러오는 중입니다.";
    try {
      const [items, wanted] = await Promise.all(["design/approved.json", "design/wanted.json"]
        .map(async path => (await read(path, { cache: "no-cache" })).json()));
      if (turn !== this.turn) return;
      const list = shelves(items, wanted);
      this.items = items;
      $("vault-file").disabled = false;
      $("vault-note").textContent = `승인본 ${list.filter(s => s.now).length}건 · 미확보 ${list.filter(s => !s.now).length}건`;
      const projects = [...new Set(list.map(s => s.project))];
      $("vault-list").replaceChildren(...projects.map(p => el("section", {}, el("h3", {}, PROJECT[p] ?? p),
        ...list.filter(s => s.project === p).map(s => this.shelf(s)))));
    } catch {
      if (turn === this.turn) $("vault-note").textContent = "승인본 목록을 읽지 못했습니다. 무엇이 최신인지 알 수 없어 아무것도 표시하지 않습니다.";
    }
  }

  shelf({ key, name, now, before, drafts, missing }) {
    const title = el("h4", {}, name);
    if (!now) {
      return el("article", { id: `vault-${key.replace("/", "-")}` }, title, el("p", { class: "warn" }, "승인본 미확보"),
        el("p", { class: "small" }, missing?.reason ?? "승인된 버전이 없습니다. 초안은 승인본이 아닙니다."), this.past(before, drafts));
    }
    const state = el("p", { class: "small", role: "status" });
    const place = el("div", { class: "original" });
    const box = el("article", { id: `vault-${key.replace("/", "-")}` }, title,
      el("p", {}, el("strong", { class: "badge" }, "현재 승인본"), ` 버전 ${now.version} · `, el("time", {}, `${now.approved_on} 승인`), now.covers ? " · 합본" : ""),
      now.value !== null ? el("p", { class: "value" }, now.value) : place, state);
    const links = el("div", { class: "actions" });
    if (EVIDENCE.test(now.evidence)) links.append(link(now.evidence, "승인 기록"));
    if (now.value !== null) state.textContent = "승인된 글자 그대로입니다.";
    else if (FILE.test(now.file ?? "") && now.sha256) {
      this.show(now, place, state, links);
    } else if (now.vault) state.textContent = "비공개 원본입니다. 여기에는 표시하지 않습니다. Drive에서 연 파일은 아래의 파일 검사로 확인하세요.";
    else state.textContent = "시안 이미지 원본은 미확보입니다. 승인된 것은 승인 기록의 글입니다.";
    // A search in the user's own Drive: it needs their login and tells nobody the address of the file.
    if (now.vault) links.append(link(`https://drive.google.com/drive/search?q=${encodeURIComponent(`${now.project}-${now.asset}-${now.version}`)}`, "비공개 보관함"));
    if (now.checked_on) box.append(el("p", { class: "small" }, `보관함 원본 대조: ${now.checked_on}`));
    box.append(links, this.past(before, drafts) ?? "");
    return box;
  }

  past(before, drafts) {
    if (!before.length && !drafts.length) return null;
    const line = (i, word) => el("li", {}, `${word} · 버전 ${i.version}${i.approved_on ? ` · ${i.approved_on} 승인` : ""}${i.covers ? " · 합본" : ""} `,
      EVIDENCE.test(i.evidence ?? "") ? link(i.evidence, "기록") : null);
    return el("details", {}, el("summary", {}, `이력 ${before.length + drafts.length}건 (쓰지 않음)`),
      el("ul", {}, ...before.map(i => line(i, "이전 승인본")), ...drafts.map(i => line(i, "초안"))));
  }

  async show(item, place, state, links) {
    const turn = this.turn;
    state.textContent = "원본을 확인하는 중입니다.";
    let bytes;
    try { bytes = await (await read(item.file)).arrayBuffer(); } catch {
      if (turn === this.turn) state.textContent = "원본을 열지 못했습니다. 다른 이미지로 대신하지 않습니다.";
      return;
    }
    const same = await digest(bytes) === item.sha256;
    if (turn !== this.turn) return;
    if (!same) {
      state.className = "failed";
      state.textContent = "파일이 승인된 원본과 다릅니다. 표시하지 않습니다.";
      return;
    }
    const url = URL.createObjectURL(new Blob([bytes], { type: TYPE[FILE.exec(item.file)[1]] }));
    this.urls.push(url);
    place.append(el("img", { src: url, alt: `${nameOf(item)} 현재 승인본` }));
    links.append(link(`https://github.com/${REPO}/blob/main/${item.file}`, "원본 파일")); // no way to a file that failed the check
    state.textContent = "방금 원본과 대조함 · 일치";
  }

  /** The file stays on this device. */
  async check(input) {
    const file = input.files[0], turn = this.turn, items = this.items, out = $("vault-verdict");
    if (!file || !items) return;
    out.className = "";
    out.textContent = "확인하는 중입니다.";
    let answer;
    try { answer = judge(items, await digest(await file.arrayBuffer())); } catch { answer = { ok: false, text: "파일을 읽지 못했습니다. 확인되지 않았습니다." }; }
    if (turn !== this.turn) return;
    out.className = answer.ok ? "good" : "failed";
    out.textContent = answer.text;
    input.value = ""; // the same file can be chosen again
  }
}
