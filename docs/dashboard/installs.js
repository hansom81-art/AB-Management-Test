// The app install centre (#245), behind the bell. The bell counts new apps that can be installed, and nothing else.
// The list and the checks are files of the install page next door. "Installable" is said only after the deployed page,
// manifest, service worker and icons were read just now.
import { clock, el } from "./dom.js";

const INSTALL = new URL("../install/", import.meta.url).href, SELF = "nexus";
const WAIT = 4000; // a press allows the browser's question for five seconds
const $ = id => document.getElementById(id);
const alone = () => matchMedia("(display-mode: standalone)").matches;

export class Installs {
  /** `own`: takes the browser's offer to install NEXUS itself, if there is one. */
  constructor({ own }) {
    Object.assign(this, { own, turn: 0, cards: [], waiting: null, asked: null, busy: false, readAt: 0 });
    const box = $("apps");
    this.manifest = document.querySelector("link[rel=manifest]");
    this.home = this.manifest.href;
    $("open-apps").addEventListener("click", () => { box.showModal(); this.load(); });
    box.addEventListener("click", event => { if (event.target === box) box.close(); });
    box.addEventListener("close", () => { this.turn += 1; this.cards = []; for (const id of ["apps-new", "apps-rest"]) $(id).replaceChildren(); $("apps-others").hidden = true; });
    if (alone()) this.tools().then(t => t.installedAt(SELF) ?? t.noteInstalled(SELF)).catch(() => {});
    setTimeout(() => this.count(), 1500); // the work status comes first
    document.addEventListener("visibilitychange", () => { if (!document.hidden && Date.now() - this.readAt > 3600e3) this.count(); });
  }
  tools() { return import(`${INSTALL}check.js`); }
  async list() {
    const [answer, tools, model] = await Promise.all([fetch(`${INSTALL}projects.json`, { cache: "no-store" }), this.tools(), import(`${INSTALL}model.js`)]);
    if (!answer.ok) throw new Error(String(answer.status));
    return { data: await answer.json(), tools, model };
  }
  fresh(p, tools) { return p.kind === "pwa" && !tools.installedAt(p.id) && !(p.id === SELF && alone()); }
  badge(number) {
    $("apps-count").hidden = !number;
    $("apps-count").textContent = String(number);
    $("open-apps").setAttribute("aria-label", number ? `앱 설치 센터 · 새 앱 ${number}개` : "앱 설치 센터");
  }
  /** Only apps that the user has not seen yet are read, so this is empty work on most starts. */
  async count() {
    this.readAt = Date.now();
    try {
      const { data, tools } = await this.list(), unseen = data.projects.filter(p => this.fresh(p, tools) && !tools.wasSeen(p.id));
      const found = await Promise.all(unseen.map(p => tools.inspect(p)));
      if (!$("apps").open) this.badge(unseen.filter((p, i) => found[i].ok && !tools.wasSeen(p.id)).length);
    } catch { /* not read: nothing is claimed */ }
  }

  async load() {
    const turn = ++this.turn, note = $("apps-note");
    note.textContent = "앱을 확인하는 중입니다.";
    try {
      const { data, tools, model } = await this.list();
      if (turn !== this.turn) return;
      this.cards = data.projects.map(p => new Card(this, p, model.latest(data, p.id)?.stage ?? p.state, tools, model));
      const isNew = c => this.fresh(c.p, tools), top = this.cards.filter(isNew), rest = this.cards.filter(c => !isNew(c));
      $("apps-new").replaceChildren(...top.map(c => c.box));
      $("apps-rest").replaceChildren(...rest.map(c => c.box));
      await Promise.all(this.cards.map(c => c.check()));
      if (turn !== this.turn) return;
      const ready = top.filter(c => c.found.ok);
      $("apps-rest").prepend(...top.filter(c => !c.found.ok).map(c => c.box)); // cannot be installed, so it is not offered as new
      const others = this.cards.length - ready.length;
      $("apps-others").hidden = !others;
      $("apps-others").open = !ready.length;
      $("apps-others").querySelector("summary").textContent = `다른 앱 ${others}개`;
      note.textContent = ready.length ? `새로 설치할 수 있는 앱 ${ready.length}개` : "새로 설치할 앱이 없습니다.";
      tools.noteSeen(ready.map(c => c.p.id));
      this.badge(0);
    } catch { if (turn === this.turn) note.textContent = "앱 목록을 불러오지 못했습니다. 인터넷 연결을 확인하고 다시 열어 주세요."; }
  }

  /** An offer that arrives after a press belongs to the app that was pressed. */
  take(event) {
    if (!this.waiting) {
      this.tools().then(t => t.noteAbsent(SELF)).catch(() => {});
      return false;
    }
    this.waiting(event);
    return true;
  }
  /**
   * The browser offers only the app whose manifest the open page names. So the page names the pressed app for a moment,
   * and one press is enough. Null when this browser does not offer it.
   */
  async offer(p) {
    if (!("onbeforeinstallprompt" in window)) return null;
    const ready = this.own(); // for NEXUS it is already here. For another app this offer ends now, and comes back with the manifest
    if (p.id === SELF) return ready;
    return new Promise(done => {
      const end = event => { clearTimeout(timer); this.waiting = null; done(event); };
      const timer = setTimeout(end, WAIT, null);
      this.waiting = end;
      this.manifest.href = new URL(`../${p.path}manifest.webmanifest`, INSTALL).href;
    });
  }
  restore() { if (this.manifest.href !== this.home) this.manifest.href = this.home; }
  /** Told by the browser. True when it was NEXUS itself. */
  installed() {
    const id = this.asked ?? SELF;
    this.asked = null;
    this.restore();
    this.tools().then(t => { t.noteInstalled(id); const card = this.cards.find(c => c.p.id === id); if (card) { card.said = "설치했습니다."; card.draw(); } }).catch(() => {});
    return id === SELF;
  }
}

class Card {
  constructor(centre, p, stage, tools, model) {
    Object.assign(this, { centre, p, tools, model, found: { ok: false }, checked: false, said: "", guide: false });
    this.img = el("img", { alt: "", width: 48, height: 48, hidden: true });
    this.state = el("p", { className: "badge", role: "status" });
    this.acts = el("div", { className: "actions" });
    this.steps = el("div", { className: "howto", hidden: true });
    this.box = el("article", { id: `app-${p.id}` }, el("div", { className: "name" }, this.img, el("div", {}, el("h3", {}, p.name),
      el("p", { className: "small" }, `${model.STAGE[stage][0]} · ${p.about}`))), this.state, this.acts, this.steps);
    this.draw();
  }
  async check() {
    if (this.p.kind === "pwa") this.found = await this.tools.inspect(this.p);
    this.checked = true;
    if (this.found.icon) { this.img.src = this.found.icon; this.img.hidden = false; }
    this.draw();
  }
  words() {
    const { p, tools, found } = this, at = tools.installedAt(p.id);
    if (this.said) return this.said;
    if (p.kind === "soon") return "준비 중 · 아직 설치할 수 없음";
    if (p.kind !== "pwa") return "";
    if (p.id === SELF && alone()) return "지금 설치된 앱으로 보고 있습니다.";
    if (!this.checked) return "확인하는 중";
    if (!found.ok) return `설치 불가 · ${found.why}`;
    return at ? `이 브라우저에서 ${clock(at)}에 설치함. 그 뒤에 지웠는지는 알 수 없습니다.` : "설치 가능";
  }
  draw() {
    const { p, found, model } = this, to = model.target(p), here = p.id === SELF && alone(), at = this.tools.installedAt(p.id), ok = found.ok && !this.said;
    this.state.textContent = this.words();
    this.state.className = ok && !at && !here ? "badge ok" : "badge";
    const install = el("button", { type: "button", className: found.ok && !at ? "main" : "", disabled: !found.ok || this.centre.busy, onclick: () => this.install() }, at ? "다시 설치" : "설치");
    const open = to && el("a", { href: new URL(to, INSTALL).href }, "앱 열기");
    this.acts.replaceChildren(...(here ? [] : p.kind === "soon" ? [install] : p.kind !== "pwa" ? [el("a", { href: `${INSTALL}?p=${p.id}` }, "받는 방법")]
      : [this.guide ? null : install, open].filter(Boolean)));
    this.steps.hidden = !this.guide;
  }
  say(words) { this.said = words; for (const c of this.centre.cards) c.draw(); }

  async install() {
    const { centre, p, tools } = this;
    if (centre.busy) return;
    centre.busy = true;
    this.say("설치 창을 여는 중");
    try {
      const event = await centre.offer(p);
      if (!event) { centre.restore(); return this.help(); }
      tools.noteAbsent(p.id);
      centre.asked = p.id;
      await event.prompt();
      if ((await event.userChoice).outcome === "accepted") {
        if (centre.asked === p.id) this.said = "설치하는 중입니다. 끝나면 홈 화면에 아이콘이 생깁니다."; // may already be done
      } else {
        this.said = "설치하지 않았습니다.";
        centre.asked = null;
        centre.restore();
      }
    } catch { centre.asked = null; centre.restore(); this.help(); } finally { centre.busy = false; this.say(this.said); }
  }
  /** One step for this browser, and the exact address for another one. */
  help() {
    const address = new URL(this.model.target(this.p), INSTALL).href, copy = el("button", { type: "button", onclick: async () => {
      try { await navigator.clipboard.writeText(address); copy.textContent = "복사했습니다"; } catch { copy.textContent = "복사하지 못함. 주소를 길게 누르세요"; }
    } }, "앱 주소 복사");
    this.guide = true;
    this.said = "이 브라우저는 설치 창을 열어 주지 않았습니다. 이미 설치했으면 홈 화면에서 여세요.";
    this.steps.replaceChildren(el("p", {}, this.model.byHand(navigator.userAgent)), el("p", { className: "small" }, "설치 메뉴가 없으면 이 주소를 Chrome이나 삼성 인터넷에서 직접 여세요."),
      el("p", { className: "small address" }, address), copy);
  }
}
