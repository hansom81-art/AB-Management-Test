// Public shell. Private records stay behind the owner's Google login.
import { seoul } from "./schedule.js";
import { el, soft } from "./ui.js";
import { recordApp } from "./systems.js";

export const plans = { events: new Map(), odd: [], now: () => seoul(Date.now()) };
export const snapshot = () => ({ today: plans.now().slice(0, 10), people: [], requests: [], cases: [], lab: [], library: [] });
export function records({ day }) {
  const url = recordApp(day || "");
  return [el("div", { class: "head" }, el("a", { class: "up", href: "#manage" }, "‹ 통합관리"),
    el("h2", { class: "title" }, "날짜별 개인 업무자료"),
    soft("업무 통화와 직접 작성한 업무 기록은 비공개 화면에서 확인하세요."),
    url ? el("a", { class: "button", href: url, target: "_blank", rel: "noopener noreferrer" }, day ? day + " 업무자료 열기" : "내 업무자료 열기")
      : el("a", { class: "button", href: "records/" }, "비공개 업무자료 연결하기"))];
}
