// One page for every project: install, open or download. An alert opens it with ?p=project&e=alert.
import { inspect, installedAt, noteAbsent, noteInstalled } from "./check.js";
import { STAGE, byHand, find, latest, system, target } from "./model.js";
const view = document.getElementById("view"), asked = new URLSearchParams(location.search), log = self.releaseLog;
const when = at => new Intl.DateTimeFormat("ko-KR", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Seoul" }).format(new Date(at));
function el(tag, more = {}, ...inside) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(more)) if (typeof v === "function") node.addEventListener(k, v); else if (v != null && v !== false) node.setAttribute(k, v === true ? "" : v);
  node.append(...inside.flat().filter(x => x != null && x !== false));
  return node;
}
const soft = text => el("p", { class: "soft" }, text);
const badge = stage => el("span", { class: `badge ${STAGE[stage][1]}` }, STAGE[stage][0]);

/** The browser offers the installation once it has read the app's own manifest, so that is what this page links to. */
function installer(p, box, ready) {
  let offer = null, fit = false;
  const show = () => {
    if (!fit || !offer) return;
    button.hidden = false;
    note.textContent = "누르면 휴대폰이나 PC가 설치를 한 번 확인합니다.";
  };
  const button = el("button", { class: "main", type: "button", hidden: true, click: async () => {
    button.disabled = true;
    offer.prompt();
    const { outcome } = await offer.userChoice;
    button.hidden = true;
    note.textContent = outcome === "accepted" ? "설치하고 있습니다. 끝나면 홈 화면이나 앱 목록에 아이콘이 생깁니다." : "설치하지 않았습니다. 이 화면을 새로 고치면 다시 고를 수 있습니다.";
  } }, `${p.name} 설치`), note = soft("설치할 수 있는지 확인하는 중");
  addEventListener("beforeinstallprompt", event => {
    event.preventDefault();
    offer = event;
    noteAbsent(p.id);
    show();
  });
  addEventListener("appinstalled", () => { noteInstalled(p.id); button.hidden = true; note.textContent = "설치했습니다. ‘앱 열기’를 누르거나 홈 화면의 아이콘을 누르세요."; });
  ready.then(found => {
    if (!found.ok) {
      note.textContent = `지금은 설치할 수 없습니다. 배포된 앱을 확인하지 못했습니다: ${found.why}`;
      return;
    }
    fit = true;
    show();
    setTimeout(byHandNow, 3000);
  });
  const seen = () => { const at = installedAt(p.id); return at ? `이 브라우저에서 ${when(at)}에 설치한 기록이 있습니다. ` : ""; };
  const byHandNow = () => { if (!offer) note.textContent = `${seen()}이미 설치했으면 ‘앱 열기’를 누르세요. 새 버전은 앱을 열면 받습니다. 처음이면: ${byHand(navigator.userAgent)}`; };
  document.head.append(el("link", { rel: "manifest", href: `../${p.path}manifest.webmanifest` }));
  box.append(button, note);
}
/** The exact address, for a browser that can install when this one cannot. */
function address(to) {
  const text = new URL(to, location.href).href, said = el("span", { role: "status" });
  return el("div", { class: "address" }, soft("설치 메뉴가 보이지 않으면 이 주소를 복사해 Chrome이나 삼성 인터넷에서 직접 여세요."), el("p", { id: "address" }, text),
    el("button", { type: "button", click: async () => {
      try { await navigator.clipboard.writeText(text); said.textContent = "복사했습니다."; } catch { said.textContent = "복사하지 못했습니다. 주소를 길게 눌러 복사하세요."; }
    } }, "앱 주소 복사"), said);
}
/** The version that is live now, read from the app itself. */
async function live(p, place) {
  try {
    const answer = await fetch(`../${p.path}`, { cache: "no-store" });
    const found = answer.ok && /\d{8}-[0-9a-f]{8}/.exec(await answer.text());
    if (!found) throw new Error("version");
    place.textContent = `지금 배포된 버전 ${found[0]}`;
  } catch { place.textContent = "지금 배포된 버전을 확인하지 못했습니다."; }
}

function project(data, p) {
  const event = latest(data, p.id), to = target(p), acts = el("div", { class: "acts" }), version = soft(""), os = system(navigator.userAgent);
  const app = p.kind === "pwa" || p.kind === "web";
  const left = event?.left ?? p.left, stage = event?.stage ?? p.state;
  if (p.kind === "soon") acts.append(el("button", { type: "button", disabled: true }, "설치 준비 중"), soft("아직 배포하지 않아 설치하거나 열 수 없습니다."));
  else if (!to) acts.append(el("p", { class: "notice" }, "설치 주소를 확인하지 못해 열지 않습니다."));
  else if (app) {
    if (p.kind === "pwa") {
      const ready = inspect(p);
      installer(p, acts, ready);
      ready.then(found => { version.textContent = found.ok ? `지금 배포된 버전 ${found.version} · 설치 파일 확인함` : "지금 배포된 버전을 확인하지 못했습니다."; });
    } else live(p, version);
    acts.append(el("a", { class: "button", id: "open", href: to }, "앱 열기"), address(to));
  } else {
    if (!p.os.includes(os)) acts.append(el("p", { class: "notice" }, `${p.os.join(", ")}용입니다. 지금 기기(${os})에는 설치할 수 없습니다.`));
    acts.append(el("a", { class: "button main", href: to, rel: "noreferrer" }, p.kind === "file" ? "공식 파일 받기" : "스토어에서 열기"));
    if (p.kind === "file") acts.append(soft("받은 파일의 SHA-256이 아래와 같아야 합니다."), el("p", { class: "hash" }, p.sha256));
    version.textContent = `버전 ${p.version}`;
  }
  document.title = `${p.name} 설치와 열기`;
  view.replaceChildren(
    el("section", { class: "panel" },
      el("div", { class: "app" }, el("img", { id: "icon", alt: "", width: 64, height: 64, hidden: true }), el("div", {}, badge(stage), el("h2", { class: "title" }, p.name), soft(p.about))),
      event && el("p", { id: "line" }, `${event.update ? "업데이트: " : ""}${event.line}`), acts, version, soft(`쓸 수 있는 기기: ${p.os.join(", ")}`)),
    left.length ? el("section", { class: "panel" }, el("h3", {}, "아직 안 된 것"), el("ul", {}, left.map(x => el("li", {}, x)))) : "",
    event ? soft(`${when(event.checked)}에 실제 주소에서 버전 ${event.version}을 확인했습니다.`) : "",
    el("a", { class: "button", href: "./" }, "다른 앱과 알림 기록"));
  if (app) icon(p);
}
async function icon(p) {
  try {
    const { icons } = await (await fetch(`../${p.path}manifest.webmanifest`)).json(), img = document.getElementById("icon");
    img.src = `../${p.path}${icons[0].src}`;
    img.hidden = false;
  } catch { /* the name is enough */ }
}

async function list(data, note) {
  const seen = new Map((await log.all().catch(() => [])).map(x => [x.e, x]));
  const events = [...data.events].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).filter(e => find(data, e.project));
  view.replaceChildren(note ? el("p", { class: "notice" }, note) : "",
    el("h2", {}, "앱"), el("ul", { class: "list" }, data.projects.map(p => el("li", {}, el("a", { class: "item", href: `?p=${p.id}` }, badge(latest(data, p.id)?.stage ?? p.state), el("strong", {}, p.name), soft(p.about))))),
    el("h2", {}, "완료 알림 기록"), events.length ? el("ul", { class: "list" }, events.map(e => {
      const here = seen.get(e.id);
      return el("li", {}, el("a", { class: "item", href: `?p=${e.project}&e=${e.id}` }, badge(e.stage), el("strong", {}, `${find(data, e.project).name} ${e.version}`), el("span", {}, e.line),
        soft(`${when(e.at)} 등록 · ${here ? `이 기기에서 ${when(here.got)}에 받음${here.opened ? ", 눌러서 열음" : ""}` : "이 기기에서 받은 기록 없음"}`)));
    })) : soft("아직 보낸 알림이 없습니다."));
}

try {
  const answer = await fetch("projects.json", { cache: "no-store" });
  if (!answer.ok) throw new Error(String(answer.status));
  const data = await answer.json(), id = asked.get("p"), p = id && find(data, id);
  if (p) project(data, p); else await list(data, id ? "알 수 없는 앱입니다. 아래에서 고르세요." : "");
} catch {
  view.replaceChildren(el("p", { class: "notice" }, "앱 정보를 불러오지 못했습니다. 인터넷 연결을 확인하고 다시 눌러 주세요."), el("button", { class: "main", type: "button", click: () => location.reload() }, "다시 시도"));
}
