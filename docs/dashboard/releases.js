// Finished projects in the bell's window (#211). One tap opens the project's own install page. The list is a file of this site,
// so opening it costs no GitHub request. What this device received is read from this device only.
import { clock, el } from "./dom.js";

const INSTALL = new URL("../install/", import.meta.url).href, STAGE = { trial: "시험판", final: "완료" }, ID = /^[a-z0-9-]{1,80}$/;

/** The newest alert of each project, newest first. */
export function rows(data, seen) {
  const last = new Map();
  for (const e of [...data.events].sort((a, b) => Date.parse(b.at) - Date.parse(a.at))) {
    const p = data.projects.find(p => p.id === e.project);
    if (p && ID.test(e.id) && ID.test(p.id) && STAGE[e.stage] && !last.has(p.id)) last.set(p.id, { href: `${INSTALL}?p=${p.id}&e=${e.id}`,
      title: `${p.name} ${STAGE[e.stage]}${e.update ? " 업데이트" : ""}`, line: e.line, at: e.at, here: seen.get(e.id) ?? null });
  }
  return [...last.values()];
}
export async function showReleases(list, text) {
  try {
    const answer = await fetch(`${INSTALL}projects.json`, { cache: "no-store" });
    if (!answer.ok) throw new Error(String(answer.status));
    const data = await answer.json();
    const seen = await import(`${INSTALL}log.js`).then(() => self.releaseLog.all()).then(all => new Map(all.map(x => [x.e, x]))).catch(() => new Map());
    const found = rows(data, seen);
    text.textContent = found.length ? "누르면 설치 화면이 열립니다." : "아직 보낸 완료 알림이 없습니다.";
    list.replaceChildren(...found.map(r => el("li", {}, el("a", { href: r.href }, el("b", {}, r.title), el("span", {}, r.line),
      el("small", {}, `${clock(r.at)} · ${r.here ? `이 기기에서 ${clock(r.here.got)}에 받음` : "이 기기에서 받은 기록 없음"}`)))));
  } catch { text.textContent = "앱 소식을 불러오지 못했습니다. 다시 열면 한 번 더 확인합니다."; }
}
