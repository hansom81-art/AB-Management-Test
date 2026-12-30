// The links of 경영지원 통합관리: the person registers each one, on this device only (#274). Nothing here says that a file exists.
import { checkMore, lent, loadMore, saveMore } from "./systems.js";
import { badge, el, soft } from "./ui.js";

const EXPECTED = ["내선번호대장", "관리 앱", "각종 대장·자료"];

function box() {
  const panel = el("section", { class: "panel system more-links", "aria-label": "대장과 관리 앱" }), said = el("p", { class: "soft", role: "status" });
  const press = (text, does, more = {}) => { const b = el("button", { type: "button", ...more }, text); b.addEventListener("click", does); return b; };

  function show(message = "") {
    const list = loadMore(), missing = EXPECTED.filter(n => !list.some(l => l.name === n));
    said.textContent = message;
    panel.replaceChildren(el("h3", {}, "대장과 관리 앱"), soft("자주 여는 대장, 앱, 자료의 주소를 이 기기에 등록해 두고 새 탭으로 엽니다."),
      el("ul", { class: "links" }, list.map((l, i) => el("li", {}, el("a", { href: l.url, target: "_blank", rel: "noopener noreferrer" }, el("span", {}, l.name), soft(new URL(l.url).host)),
        press("고치기", () => edit(i, l), { "aria-label": `${l.name} 고치기` }))),
      missing.map(name => el("li", {}, el("span", { class: "unset" }, el("span", {}, name), badge(["미등록", "ask"])), press("등록", () => edit(-1, { name, url: "" }), { "aria-label": `${name} 등록` })))),
      press("다른 링크 추가", () => edit(-1, { name: "", url: "" })), said);
  }
  function edit(at, link) {
    const plain = { autocomplete: "off", autocapitalize: "off", spellcheck: "false", type: "text" };
    const name = el("input", { ...plain, maxlength: "40" }), url = el("input", { ...plain, inputmode: "url" });
    name.value = link.name; url.value = link.url;
    const store = (list, words) => { if (saveMore(list)) show(words); else said.textContent = "이 브라우저가 저장을 막아 등록하지 못했습니다. 비공개 창이 아닌지 확인해 주세요."; };
    const form = el("form", { class: "links-form", novalidate: "" }, el("label", {}, "이름", name), el("label", {}, "주소", url),
      el("div", { class: "bar" }, el("button", { type: "submit", class: "main" }, "저장"), press("취소", () => show()),
        at < 0 ? null : press("지우기", () => store(loadMore().filter((_, i) => i !== at), "이 기기에서 지웠습니다."), { class: "danger" })));
    form.addEventListener("submit", event => {
      event.preventDefault();
      const next = checkMore(name.value, url.value), list = loadMore();
      if (!next) { said.textContent = "이름과 https로 시작하는 주소를 넣어 주세요."; return (name.value.trim() ? url : name).focus(); }
      if (list.some((l, i) => i !== at && l.name === next.name)) { said.textContent = "같은 이름이 이미 있습니다."; return name.focus(); }
      if (at < 0) list.push(next); else list[at] = next;
      store(list, "이 기기에 저장했습니다.");
    });
    said.textContent = "";
    panel.replaceChildren(el("h3", {}, "링크 등록"), form, said);
    (link.name ? url : name).focus();
  }
  show();
  return panel;
}
export const links = () => (lent() ? [el("p", { class: "notice" }, "이 기기에서 다른 직원 계정이 로그인해서 등록된 링크를 숨겼습니다. 이 기기의 주인이 직원 화면에 로그인하면 다시 나옵니다.")] : [box(), el("p", { class: "soft" }, "주소는 이 기기의 이 브라우저에만 저장됩니다. 여럿이 쓰는 PC에는 등록하지 마세요. 열 때는 원래 서비스의 로그인과 권한이 그대로 적용됩니다.")]);
