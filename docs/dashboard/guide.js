// The step-by-step guide of one request to the user (#301): which device, what to press, what to paste, and what should appear.
// It only shows text and opens links. Nothing is run or sent from here.
import { DEVICES } from "./guide-data.js";
import { el, heading, link } from "./dom.js";

const $ = id => document.getElementById(id);
const HERE = `${location.origin}${location.pathname}`;
export const address = number => `${HERE}#guide-${number}`;
/** Only used for a warning. Everything can be read on every device. */
export const onPhone = () => navigator.userAgentData?.mobile || /Android|iPhone|iPad|Mobile/.test(navigator.userAgent);

export const device = guide => {
  const { icon, label } = DEVICES[guide.device];
  return [el("span", { className: "device-icon", "aria-hidden": "true" }, icon), el("strong", {}, label)];
};

export class Guide {
  /** `guarded`: checks the newest state before a link opens. `mark`: the "done" button of the card, or null. `closed`: after leaving. */
  constructor({ guarded, mark, closed }) {
    Object.assign(this, { guarded, mark, closed, card: null });
    $("guide").addEventListener("close", () => {
      this.card = null;
      if (/^#guide-/.test(location.hash)) history.replaceState(history.state, "", location.pathname + location.search);
      this.closed();
    });
    $("guide").addEventListener("click", event => { if (event.target === $("guide")) $("guide").close(); }); // outside the panel
    $("guide-close").addEventListener("click", () => $("guide").close());
  }

  open(card) {
    this.card = card;
    this.draw();
    if (!$("guide").open) $("guide").showModal();
    $("guide").scrollTop = 0;
    $("guide-title").focus({ preventScroll: true });
  }

  /** The state changed while the guide was open: what is written here may no longer be needed. */
  stop(words) {
    if (!this.card) return;
    $("guide-stop").textContent = words;
    $("guide-stop").hidden = false;
    $("guide").scrollTop = 0;
  }

  say(words) {
    $("guide-said").textContent = words;
    clearTimeout(this.quiet);
    this.quiet = setTimeout(() => { $("guide-said").textContent = ""; }, 5000);
  }

  copy(name, words, id) {
    const box = el("pre", { id, tabIndex: 0 }, words), button = el("button", { type: "button", className: "copy" }, `${name} 복사`);
    button.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(words);
        button.textContent = "복사됨 ✓";
        this.say(`${name}: 복사했습니다.`);
        setTimeout(() => { button.textContent = `${name} 복사`; }, 3000);
      } catch {
        const range = document.createRange();
        range.selectNodeContents(box);
        getSelection().removeAllRanges();
        getSelection().addRange(range);
        this.say("자동으로 복사하지 못했습니다. 선택된 글을 길게 누르거나 Ctrl+C를 눌러 복사하세요.");
      }
    });
    return el("div", { className: "copybox" }, el("p", { className: "small" }, name), box, el("p", { className: "actions" }, button));
  }

  draw() {
    const c = this.card, { guide, action, purpose } = c.ask, phone = onPhone();
    const wrong = guide.device === "laptop" && phone ? "laptop" : guide.device === "phone" && !phone ? "phone" : null;
    const other = wrong === "laptop" ? "노트북" : "휴대폰";
    this.say("");
    $("guide-stop").hidden = true;
    $("guide-title").textContent = action || heading(c);
    const part = (name, ...children) => el("section", {}, el("h3", {}, name), ...children);
    const step = (s, i) => el("li", {}, el("h4", {}, s.do), el("p", {}, s.where),
      s.link ? el("div", { className: "place" }, el("p", { className: "actions" }, this.go(s.link, c)), this.copy("주소", s.link, `guide-link-${i}`)) : null,
      ...(s.copy ?? []).map((x, k) => this.copy(x.name, x.text, `guide-copy-${i}-${k}`)),
      s.same ? el("p", { className: "small" }, s.same) : null);
    $("guide-body").replaceChildren(...[
      el("p", { className: `device d-${guide.device}` }, ...device(guide)),
      el("p", { className: "small" }, guide.device_why),
      wrong ? el("div", { className: "notice", id: "guide-wrong" }, el("p", {}, el("strong", {}, `지금 보는 기기에서는 실행할 수 없습니다. `),
        `순서는 여기서 읽을 수 있습니다. 실행은 ${other}에서 하세요. 아래 주소를 ${other}의 브라우저에서 열면 이 안내가 그대로 나옵니다.`),
      this.copy("안내 주소", address(c.number), "guide-address")) : null,
      purpose ? el("p", {}, `목적: ${purpose}`) : null,
      part("준비물", el("ul", {}, ...guide.prepare.map(p => el("li", {}, p)))),
      part("순서", el("ol", { className: "guide-steps" }, ...guide.steps.map(step))),
      part("이렇게 나오면 정상", el("p", {}, guide.good), el("p", { className: "small" }, "화면에 나오는 예"), el("pre", { tabIndex: 0 }, guide.result)),
      part("다르게 나오면", el("dl", { className: "guide-trouble" }, ...guide.trouble.map(t => el("div", {}, el("dt", {}, t.see), el("dd", {}, t.fix))))),
      part("다 했으면", el("p", {}, guide.done), this.end(c)),
      el("p", { className: "small" }, `확인한 근거: ${guide.checked}`),
    ].filter(Boolean));
  }

  go(href, c) {
    const a = link(href, "주소 열기");
    a.className = "main";
    return this.guarded(a, c);
  }

  end(c) {
    const back = el("button", { type: "button", id: "guide-back" }, "NEXUS로 돌아가기");
    back.addEventListener("click", () => $("guide").close());
    const mark = this.mark(c);
    const box = el("div", { id: "guide-end" }, mark ? el("p", { className: "small" }, mark.on
      ? "조치했다고 표시했습니다. 아직 확인 전입니다. NEXUS로 돌아가 Claude나 GPT에게 요청하면 결과를 확인합니다."
      : "표시는 완료 처리가 아닙니다. 표시하면 AI에게 확인을 요청하는 버튼이 열립니다.") : null,
    el("p", { className: "actions" }, mark?.button, back));
    mark?.button.addEventListener("click", () => { $("guide-end").replaceWith(this.end(c)); $("guide-mark").focus(); });
    return box;
  }
}
