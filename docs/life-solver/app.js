import * as m from "./model.js";
import * as v from "./vault.js";
import * as tr from "./transfer.js";
import { badge, button, download, el, field, pick, shrink, soft, when } from "./ui.js";

const $ = id => document.getElementById(id);
const IDLE = 10 * 60_000; // locks after this long without a touch
const TABS = { home: "홈", list: "목록", archive: "아카이브", settings: "설정" };
let vault = null, exists = false, offer = null, touched = Date.now();
let filter = { text: "", status: "open", category: "", priority: "" }, archive = "";
let pictures = [], line = Promise.resolve(), opened = new Set(), confirmed = null, bringing = null;

const doc = () => vault.doc;
const place = () => { const [view, id] = location.hash.slice(1).split("/"); return { view: view || "home", id }; };
const go = hash => { if (location.hash === `#${hash}`) draw(); else location.hash = hash; };
const problemOf = (data, id) => data.problems.find(p => p.id === id);

let hide;
function say(text, bad = false) {
  $("said").textContent = text;
  $("said").hidden = false;
  clearTimeout(hide);
  hide = setTimeout(() => { $("said").hidden = true; }, bad ? 12_000 : 5000);
}

/** Every change goes through here: a copy is changed and saved, and the screen moves only after it was saved. */
function commit(change, message, photos) {
  const mine = vault;
  const run = async () => {
    if (!mine || vault !== mine) return false; // locked meanwhile
    try {
      const copy = structuredClone(mine.doc);
      const result = change(copy) ?? true;
      await mine.save(copy, photos);
      if (vault !== mine) return false;
      draw();
      if (message) say(message);
      return result;
    } catch (error) {
      if (error instanceof v.Conflict) {
        await mine.reload();
        if (vault === mine) draw();
        say("다른 창에서 먼저 바뀐 내용을 불러왔습니다. 방금 한 일은 저장되지 않았으니 다시 하세요.", true);
      } else say(error.name === "QuotaExceededError" ? "저장 공간이 부족해 저장하지 못했습니다." : `저장하지 않았습니다: ${error.message}`, true);
      return false;
    }
  };
  return (line = line.then(run, run));
}
const change = (id, act, message, photos) => commit(data => act(problemOf(data, id)), message, photos);

/** The first press asks, the second one does it. */
function careful(name, text, act) {
  if (confirmed !== name) return button(text, () => { confirmed = name; draw(); }, "danger");
  return el("div", { class: "row", role: "group", "aria-label": `${text} 확인` }, el("strong", {}, "정말 할까요? 되돌릴 수 없습니다."),
    button(text, () => { confirmed = null; act(); }, "danger"), button("그만두기", () => { confirmed = null; draw(); }));
}
const form = (attributes, submit, ...inside) =>
  el("form", { ...attributes, submit: event => { event.preventDefault(); submit(new FormData(event.target), event.target); } }, ...inside);
const more = (name, title, ...inside) => el("details", { "data-name": name, open: opened.has(name),
  toggle: e => { if (e.target.isConnected) opened[e.target.open ? "add" : "delete"](name); } },
  el("summary", {}, title), el("div", { class: "body" }, ...inside));
async function copy(text) {
  try { await navigator.clipboard.writeText(text); say("복사했습니다."); }
  catch { say("복사하지 못했습니다. 글을 길게 눌러 직접 복사하세요.", true); }
}
async function send(text) {
  try { await navigator.share({ text }); } catch (error) { if (error.name !== "AbortError") await copy(text); }
}
const senders = text => el("div", { class: "row" }, navigator.share ? button("AI 앱으로 보내기", () => send(text()), "main") : null,
  button("복사", () => copy(text()), navigator.share ? "" : "main"));
const paste = (name, rows = 5) => el("textarea", { name, rows, autocomplete: "off", placeholder: "AI의 답 전체를 붙여 넣으세요" });

// Lock

function lock(message) {
  if (!vault) return;
  keepDraft();
  const mine = vault;
  line.finally(() => { if (vault === mine) { vault = null; confirmed = bringing = null; opened = new Set(); filter.text = archive = ""; draw(); if (message) say(message); } });
}
function entrance() {
  const enter = async (target, act) => {
    const press = target.querySelector("button");
    press.disabled = true;
    press.textContent = "여는 중…";
    try { vault = await act(); m.open(vault.doc); exists = true; touched = Date.now(); draw(); navigator.storage?.persist?.().catch(() => {}); }
    catch (error) { vault = null; draw(); $("wrong").textContent = error.message; $("wrong").hidden = false; }
  };
  const secret = (name, label, kind) => field(label, el("input", { name, type: "password", required: true, autocomplete: kind }));
  const wrong = el("p", { id: "wrong", class: "badge bad", role: "alert", hidden: true });
  const restore = more("restore", "백업 파일에서 가져오기", form({ id: "restore" }, async (data, target) => {
    if (exists && !data.get("sure")) return say("이 기기의 자료를 지우고 바꾼다는 확인이 필요합니다.", true);
    const text = await data.get("file").text();
    enter(target, () => v.restore(text, data.get("pass"), m.open));
  }, field("백업 파일", el("input", { name: "file", type: "file", accept: ".json,application/json", required: true })),
  secret("pass", "그 백업을 만들 때의 암호", "current-password"),
  exists ? el("label", { class: "tick" }, el("input", { type: "checkbox", name: "sure" }), "이 기기에 있는 자료를 모두 지우고 바꿉니다") : null,
  el("button", {}, "가져오기")));
  if (exists) return [el("h2", { class: "title" }, "잠겨 있습니다"), wrong,
    form({ class: "panel", id: "unlock" }, (data, target) => enter(target, () => v.unlock(data.get("pass"))),
      secret("pass", "암호", "current-password"), el("button", { class: "main" }, "열기")), restore];
  return [el("h2", { class: "title" }, "생활 문제를 끝까지 해결합니다"), wrong,
    el("p", { class: "notice" }, "자료는 이 기기의 브라우저 안에만 암호화해 저장합니다. 암호를 잊으면 누구도 되살릴 수 없습니다."),
    form({ class: "panel", id: "setup" }, (data, target) => {
      if (data.get("pass") !== data.get("same")) return say("두 암호가 다릅니다.", true);
      enter(target, () => v.setup(data.get("pass"), m.blank()));
    }, secret("pass", `새 암호 (${v.SHORTEST}자 이상)`, "new-password"), secret("same", "한 번 더", "new-password"),
    el("button", { class: "main" }, "시작하기")), restore];
}

// Screens

function card(p) {
  const d = m.due(p);
  return el("li", {}, el("a", { class: "item", href: `#p/${p.id}` }, el("strong", {}, p.title),
    el("span", {}, badge(m.STATUSES[p.status], p.status === "done" ? "ok" : p.status === "doing" ? "go" : ""),
      p.priority === "high" ? [" ", badge("급함", "ask")] : null, d ? [" ", badge(d.text, d.colour)] : null),
    el("span", { class: "soft" }, p.next && p.status !== "done" ? `다음: ${p.next}` : m.CATEGORIES[p.category])));
}
const cards = (list, none) => list.length ? el("ul", { class: "list" }, list.map(card)) : el("p", { class: "panel soft" }, none);

function home() {
  const all = doc().problems, n = m.counts(all), soon = m.reminders(all);
  const waiting = all.filter(p => p.status !== "done" && p.requests.some(r => ["waiting", "failed"].includes(r.state)));
  const last = doc().backedUp, old = all.length && (!last || Date.now() - Date.parse(last) > 7 * 864e5);
  return [el("h2", { class: "title" }, "무엇을 해결할까요?"),
    el("div", { class: "row" }, el("a", { class: "button main", href: "#new/voice" }, "음성으로 등록"), el("a", { class: "button", href: "#new" }, "글로 등록")),
    el("div", { class: "counts" }, Object.entries(m.STATUSES).map(([s, name]) =>
      el("button", { type: "button", "data-status": s, click: () => { if (s === "done") return go("archive"); filter = { text: "", status: s, category: "", priority: "" }; go("list"); } },
        el("b", {}, String(n[s])), el("span", {}, name)))),
    soon.length ? el("section", { id: "soon" }, el("h3", {}, "기한 확인"), cards(soon.map(x => x.problem))) : null,
    waiting.length ? el("section", { id: "asked" }, el("h3", {}, "AI의 답을 가져올 문제"), cards(waiting)) : null,
    old ? el("p", { class: "notice" }, last ? "마지막 백업이 7일을 넘었습니다. " : "아직 백업이 없습니다. 브라우저의 자료를 지우면 함께 사라집니다. ", el("a", { href: "#settings" }, "백업하기")) : null,
    el("section", {}, el("h3", {}, "열린 문제"), cards(m.find(all, { status: "open" }).slice(0, 5), "열린 문제가 없습니다."))];
}

const fields = p => [
  field("제목", el("input", { name: "title", value: p.title, required: true, maxlength: 120, autocomplete: "off" })),
  field("상황", el("textarea", { name: "details", rows: 5, maxlength: 4000 }, p.details)),
  el("div", { class: "pair" }, field("분류", pick("category", m.CATEGORIES, p.category || "etc")), field("우선순위", pick("priority", m.PRIORITIES, p.priority || "normal"))),
  el("div", { class: "pair" }, field("발생일", el("input", { name: "occurred", type: "date", value: p.occurred ?? "" })), field("기한", el("input", { name: "due", type: "date", value: p.due ?? "" }))),
  field("담당", el("input", { name: "owner", value: p.owner ?? "", maxlength: 60, autocomplete: "off" }))];
const typed = target => ({ ...Object.fromEntries(new FormData(target)), keepOriginal: target.elements.keepOriginal?.checked ?? false });

function register(voice) {
  const start = doc().draft ?? { title: "", details: "", occurred: m.today() };
  const same = el("div", { id: "same" });
  const check = () => {
    const list = m.similar(doc().problems, target.elements.title.value);
    same.replaceChildren(...(list.length ? [el("div", { class: "notice" }, el("p", {}, "비슷한 문제가 이미 있습니다. 같은 문제이면 그 기록을 이어 쓰세요."),
      el("ul", { class: "list" }, list.map(card)))] : []));
    return list.length;
  };
  let asked = false;
  const target = form({ class: "panel", id: "new", input: event => { if (event.target.name === "title") { asked = false; check(); } } }, async (_, f) => {
    if (!asked && check()) { asked = true; f.querySelector(".main").textContent = "다른 문제로 새로 등록"; same.scrollIntoView({ block: "center" }); return; }
    f.querySelector(".main").disabled = true;
    const input = typed(f);
    const made = await commit(data => { const p = m.create(input); data.problems.push(p); data.draft = null; return p; }, "등록했습니다.");
    if (made) go(`p/${made.id}`); else f.querySelector(".main").disabled = false;
  }, ...fields(start),
  more("original", "말한 그대로의 원문 (선택)", field("원문", el("textarea", { name: "original", rows: 4, maxlength: 4000 }, start.original ?? "")),
    el("label", { class: "tick" }, el("input", { type: "checkbox", name: "keepOriginal", checked: start.keepOriginal === true }), "원문도 보관하는 데 동의합니다"),
    soft("동의하지 않으면 원문은 저장하지 않습니다.")),
  same, el("button", { class: "main" }, "등록"));
  const bring = form({ id: "bring" }, async data => {
    try {
      const got = m.intake(m.parse(data.get("answer")));
      await commit(d => { d.draft = { ...got, keepOriginal: false }; }, "내용을 채웠습니다. 확인하고 등록하세요.");
    } catch (error) { say(`가져오지 못했습니다: ${error.message}`, true); }
  }, field("AI가 정리한 답", paste("answer")), el("button", {}, "내용 채우기"));
  if (voice) opened.add("voice");
  return [el("h2", { class: "title" }, "새 문제"), more("voice", "음성으로 등록하는 방법",
    el("p", {}, el("strong", {}, "키보드로: "), "아래 '상황' 칸을 누르고 휴대폰 키보드의 마이크로 말하세요. 음성 처리는 키보드 앱이 합니다."),
    el("p", {}, el("strong", {}, "GPT 음성으로: "), "아래 안내문을 GPT에 보낸 뒤 음성으로 설명하고, 정리된 답을 가져와 붙여 넣으세요."),
    senders(() => m.INTAKE), bring, soft("이 앱은 소리를 직접 녹음하거나 받아 적지 않으며, GPT와 자동으로 연결되어 있지 않습니다.")), target];
}

function filters(list, result) {
  const put = () => result.replaceChildren(cards(m.find(doc().problems, filter), "맞는 문제가 없습니다."));
  const set = key => event => { filter[key] = event.target.value; put(); };
  put();
  return el("div", { class: "panel" }, field("찾기", el("input", { type: "search", value: filter.text, input: set("text"), autocomplete: "off" })),
    el("div", { class: "pair" }, field("상태", pick("status", { open: "열린 문제", waiting: "해결 대기", doing: "진행 중", done: "완료", "": "전체" }, filter.status, { change: set("status") })),
      field("분류", pick("category", { "": "전체", ...m.CATEGORIES }, filter.category, { change: set("category") }))),
    field("우선순위", pick("priority", { "": "전체", ...m.PRIORITIES }, filter.priority, { change: set("priority") })));
}
function listing() {
  const result = el("div", { id: "result", "aria-live": "polite" });
  return [el("h2", { class: "title" }, "목록"), filters(filter, result), result];
}
function shelf() {
  const result = el("div", { id: "result", "aria-live": "polite" });
  const put = () => result.replaceChildren(cards(m.find(doc().problems, { text: archive, status: "done" }), "완료한 문제가 없거나 맞는 것이 없습니다."));
  put();
  return [el("h2", { class: "title" }, "아카이브"), soft("끝낸 문제와 해결 방법입니다. 같은 문제가 생기면 열어서 재발로 다시 시작하세요."),
    el("div", { class: "panel" }, field("찾기", el("input", { type: "search", value: archive, autocomplete: "off", input: e => { archive = e.target.value; put(); } }))), result];
}

function research(p, r, latest) {
  const inside = [el("p", {}, r.summary),
    r.options.map(o => el("div", { class: "option" }, el("h4", {}, o.name, " ", o.name === r.recommended ? badge(`${r.source}의 추천`, "go") : null),
      el("dl", {}, el("dt", {}, "비용"), el("dd", {}, o.cost ? m.money(o.cost) : o.costText || "미확인"), el("dt", {}, "시간"), el("dd", {}, o.time || "미확인"),
        el("dt", {}, "장점"), el("dd", {}, o.pros.join(" / ") || "없음"), el("dt", {}, "단점"), el("dd", {}, o.cons.join(" / ") || "없음")))),
    r.scripts.map((s, i) => el("div", { class: "option" }, el("h4", {}, `${s.kind === "call" ? "전화할 말" : "보낼 문자"}${s.to ? ` · ${s.to}` : ""}`),
      el("p", { class: "quote" }, s.text), button("복사", () => copy(s.text)))),
    r.questions.length ? el("div", {}, el("h4", {}, "AI가 묻는 것"), el("ul", {}, r.questions.map(q => el("li", {}, q)))) : null,
    r.uncertain.length ? el("div", { class: "notice" }, el("h4", {}, "확인하지 못한 것"), el("ul", {}, r.uncertain.map(q => el("li", {}, q)))) : null,
    el("div", {}, el("h4", {}, "출처"), r.evidence.length ? el("ul", { class: "sources" }, r.evidence.map((e, i) => el("li", {},
      el("a", { href: e.url, target: "_blank", rel: "noopener noreferrer" }, e.title), " ", soft(new URL(e.url).hostname),
      e.checked ? badge(`내가 확인함 · ${when(e.checked)}`, "ok") : button("열어서 확인했음", () =>
        change(p.id, x => { x.research.find(y => y.id === r.id).evidence[i].checked = new Date().toISOString(); }, "확인했다고 적었습니다.")))))
      : badge("출처 없음. 사실로 보지 말고 확인하세요", "ask"))];
  const title = `${r.source} · ${when(r.at)}`;
  return latest ? el("div", { class: "panel" }, el("h3", {}, "조사와 방법"), soft(title), ...inside) : more(r.id, `이전 조사 · ${title}`, ...inside);
}

function waiting(p, r) {
  const text = el("textarea", { rows: 6, class: "request", "aria-label": "보낼 글" }, r.state === "failed" ? m.again(r) : r.text);
  const answer = paste("answer");
  const refuse = async (pasted, error) => {
    const known = !/이미 반영|취소한|새 문제입니다|완료된/.test(error.message);
    if (known) await change(p.id, x => { Object.assign(x.requests.find(y => y.id === r.id), { state: "failed", reason: error.message }); });
    say(`반영하지 않았습니다: ${error.message}`, true);
    const box = document.querySelector(`[data-request="${r.id}"] [name=answer]`);
    if (box) box.value = pasted; // what was pasted is not lost
  };
  return el("section", { class: "panel", "data-request": r.id }, el("h3", {}, r.question || "해결 방법 조사"),
    el("p", {}, badge(m.REQUESTS[r.state], r.state === "failed" ? "bad" : "ask"), " ", el("span", { class: "soft" }, r.id)),
    r.state === "failed" ? el("p", { class: "notice" }, `${r.reason}. 아래 글을 같은 AI에게 보내면 형식을 고쳐 다시 줍니다.`) : null,
    soft("1. 보낼 글을 확인하고 이름, 주소 같은 개인정보를 지운 뒤 보내세요. 사진, 원문, 담당은 넣지 않았습니다."), text, senders(() => text.value),
    soft("2. AI의 답을 복사해 붙여 넣으세요."),
    form({ class: "reply" }, async data => {
      const pasted = data.get("answer");
      let value;
      try { value = m.parse(pasted); m.receive(structuredClone(p), value); } catch (error) { return refuse(pasted, error); }
      await change(p.id, x => { m.receive(x, value); }, "답을 반영했습니다.");
    }, field("AI의 답", answer), el("div", { class: "row" }, el("button", { class: "main" }, "답 반영"),
      r.state === "failed" ? button("글 그대로 저장", () => {
        const pasted = answer.value;
        change(p.id, x => { m.receivePlain(x, x.requests.find(y => y.id === r.id), pasted); }, "글로 저장했습니다.");
      }) : null,
      button("요청 취소", () => change(p.id, x => { x.requests.find(y => y.id === r.id).state = "cancelled"; }, "요청을 취소했습니다.")))));
}

function photos(p) {
  const strip = el("div", { class: "photos" });
  for (const photo of p.photos) {
    const img = el("img", { alt: photo.kind === "evidence" ? "완료 증거 사진" : "문제 사진" });
    vault.photo(photo.id).then(blob => { if (!img.isConnected) return; const url = URL.createObjectURL(blob); pictures.push(url); img.src = url; },
      () => img.replaceWith(badge("사진을 열지 못했습니다", "bad")));
    strip.append(el("figure", {}, img, el("figcaption", {}, photo.kind === "evidence" ? "완료 증거" : "문제", " ",
      button("지우기", () => change(p.id, x => { x.photos = x.photos.filter(y => y.id !== photo.id); x.history.push({ at: new Date().toISOString(), what: "사진 지움" }); },
        "사진을 지웠습니다.", { remove: [photo.id] })))));
  }
  const add = el("input", { type: "file", accept: "image/*", multiple: true, "aria-label": "사진 추가", change: async event => {
    try {
      const made = {}, at = new Date().toISOString(), kind = p.status === "done" ? "evidence" : "problem";
      for (const file of [...event.target.files].slice(0, 5)) made[m.id()] = await shrink(file);
      await change(p.id, x => { for (const id of Object.keys(made)) x.photos.push({ id, at, kind }); x.history.push({ at, what: `사진 ${Object.keys(made).length}장 추가` }); },
        "사진을 저장했습니다.", { add: made });
    } catch (error) { say(error.message, true); }
  } });
  return more("photos", `사진 ${p.photos.length}장`, strip, field(p.status === "done" ? "완료 증거 사진 추가" : "사진 추가", add), soft("크기를 줄이고 위치 정보를 뺀 뒤 암호화해 저장합니다."));
}

function detail(id) {
  const p = problemOf(doc(), id);
  if (!p) return [el("h2", { class: "title" }, "찾을 수 없는 문제입니다"), el("a", { href: "#list" }, "목록으로")];
  const done = p.status === "done", d = m.due(p), warn = m.caution(p), pending = p.requests.filter(r => ["waiting", "failed"].includes(r.state));
  return [
    el("div", { class: "head" }, el("p", {}, badge(m.STATUSES[p.status], done ? "ok" : p.status === "doing" ? "go" : ""), " ",
      badge(m.CATEGORIES[p.category]), " ", badge(m.PRIORITIES[p.priority], p.priority === "high" ? "ask" : "")),
    el("h2", { class: "title" }, p.title), d ? el("p", {}, badge(d.text, d.colour)) : null),
    warn ? el("p", { class: "notice", id: "caution" }, warn) : null,
    done ? el("section", { class: "panel" }, el("h3", {}, "해결한 방법"), p.completions.slice(-1).map(c => [el("p", { class: "quote" }, c.evidence), soft(when(c.at))]),
      el("div", { class: "row" }, button("재발: 다시 시작", () => change(id, x => m.reopen(x, true), "재발로 다시 열었습니다."), "main"),
        button("아직 안 끝났음", () => change(id, x => m.reopen(x, false), "다시 열었습니다."))))
      : el("section", { class: "panel" }, el("h3", {}, "다음 행동"), el("p", {}, p.next || "아직 없습니다. AI에게 물어보거나 '내용 고치기'에서 적으세요."),
        el("div", { class: "row" }, p.status === "waiting" ? button("해결 시작", () => change(id, x => m.setStatus(x, "doing"), "진행 중으로 바꿨습니다."), "main")
          : button("대기로 되돌리기", () => change(id, x => m.setStatus(x, "waiting"), "해결 대기로 바꿨습니다.")),
        p.due ? button("기한을 캘린더에 넣기", () => download(new Blob([m.calendar(p)], { type: "text/calendar" }), "life-solver.ics")) : null)),
    p.recurrences.length ? soft(`재발 ${p.recurrences.length}번 · 마지막 ${when(p.recurrences.at(-1).at)}`) : null,
    pending.map(r => waiting(p, r)),
    done ? null : form({ class: "panel", id: "ask" }, data => change(id, x => { m.ask(x, data.get("question")); }, "보낼 글을 만들었습니다."),
      el("h3", {}, p.turns.length ? "이어서 묻기" : "AI에게 묻기"),
      field("질문 (비우면 해결 방법 전체를 조사)", el("textarea", { name: "question", rows: 3, maxlength: 2000 })), el("button", {}, "보낼 글 만들기")),
    p.research.length ? research(p, p.research.at(-1), true) : null,
    el("section", { class: "panel" }, el("h3", {}, "할 일"), el("ul", { class: "checks" }, p.checklist.map(c => el("li", {}, el("label", { class: "tick" },
      el("input", { type: "checkbox", checked: c.done, change: e => { const on = e.target.checked; change(id, x => m.check(x, c.id, on)); } }), c.text)))),
    form({ class: "row", id: "check" }, data => change(id, x => { m.addCheck(x, data.get("text")); }),
      el("input", { name: "text", "aria-label": "새 할 일", placeholder: "새 할 일", maxlength: 500, required: true, autocomplete: "off" }), el("button", {}, "추가"))),
    photos(p),
    done ? null : more("finish", "완료로 기록", form({ id: "finish" }, data => change(id, x => m.complete(x, data.get("evidence")), "완료했습니다. 아카이브에서 다시 찾을 수 있습니다."),
      field("어떻게 해결됐고 무엇으로 확인했나요?", el("textarea", { name: "evidence", rows: 3, required: true, maxlength: 4000 })), el("button", { class: "main" }, "완료"))),
    p.turns.length ? more("turns", `지난 대화 ${p.turns.length}개`, el("ol", { class: "turns" }, p.turns.map(t => el("li", { class: t.who },
      soft(`${t.who === "me" ? "나" : t.source} · ${when(t.at)}`), el("p", { class: "quote" }, t.text))))) : null,
    p.research.slice(0, -1).reverse().map(r => research(p, r, false)),
    more("about", "상황과 원문", el("p", { class: "quote" }, p.details || "적은 내용이 없습니다."), p.original ? [el("h4", {}, "말한 그대로"), el("p", { class: "quote" }, p.original)] : soft("원문은 보관하지 않았습니다."),
      soft([p.occurred && `발생 ${p.occurred}`, p.due && `기한 ${p.due}`, p.owner && `담당 ${p.owner}`].filter(Boolean).join(" · ") || "발생일, 기한, 담당이 없습니다.")),
    more("edit", "내용 고치기", form({ id: "edit" }, data => change(id, x => { m.edit(x, Object.fromEntries(data)); }, "고쳤습니다."),
      ...fields(p), field("다음 행동", el("input", { name: "next", value: p.next, maxlength: 1000, autocomplete: "off" })), el("button", { class: "main" }, "저장"))),
    more("history", "변경 이력", el("ol", { class: "turns" }, [...p.history].reverse().map(h => el("li", {}, soft(when(h.at)), h.what)))),
    careful(`delete-${id}`, "이 문제 지우기", async () => {
      if (await commit(data => { data.problems = data.problems.filter(x => x.id !== id); }, "지웠습니다.", { remove: p.photos.map(x => x.id) })) go("home");
    })];
}

/** Shows what a file would change before anything is changed. What is here stays. */
async function look(data) {
  const mine = vault;
  try {
    const text = await data.get("file").text();
    let value, blobs = {};
    try { value = JSON.parse(text); } catch { throw new Error("읽을 수 있는 파일이 아닙니다"); }
    if (v.isBackup(value)) {
      if (!data.get("pass")) throw new Error("암호화 백업입니다. 그 백업의 암호를 적으세요");
      ({ value, blobs } = await v.peek(text, data.get("pass")));
    }
    const incoming = tr.read(value), plan = await tr.compare(doc(), incoming);
    if (vault !== mine) return;
    const lost = plan.flatMap(x => x.photos).filter(([from]) => !blobs[from]).length;
    bringing = { plan, blobs, lost, draft: Boolean(incoming.draft) };
    draw();
  } catch (error) { if (vault === mine) say(`가져오지 않았습니다: ${error.message}`, true); }
}
async function bring() {
  const { plan, blobs } = bringing, n = tr.count(plan);
  const add = Object.fromEntries(plan.flatMap(x => x.photos).filter(([from]) => blobs[from]).map(([from, to]) => [to, blobs[from]]));
  if (await commit(data => { tr.apply(data, plan); bringing = null; }, `가져왔습니다. 새 기록 ${n.new + n.copy}개, 갱신 ${n.update}개.`, { add, remove: plan.flatMap(x => x.gone ?? []) })) return;
  bringing = null;
  if (vault) draw();
}
function merging() {
  const n = bringing && tr.count(bringing.plan), some = n && n.new + n.update + n.copy;
  return el("section", { class: "panel", id: "merge" }, el("h3", {}, "다른 기록 합치기"),
    soft("암호화 백업, 암호 없이 내보낸 파일, 해결노트에서 내보낸 파일을 지금 자료에 더합니다. 지금 자료는 지우지 않고, 같은 기록은 두 번 넣지 않습니다. 먼저 암호화 백업을 받아 두면 합치기 전으로 되돌릴 수 있습니다."),
    bringing ? [el("ul", { id: "plan" }, Object.entries(tr.KINDS).filter(([k]) => n[k]).map(([k, name]) => el("li", {}, `${name}: ${n[k]}개`)), bringing.plan.length ? null : el("li", {}, "파일에 기록이 없습니다.")),
      bringing.lost ? el("p", { class: "notice" }, `사진 ${bringing.lost}장은 이 파일에 없어 가져올 수 없습니다. 사진까지 옮기려면 암호화 백업을 쓰세요.`) : null,
      bringing.draft ? el("p", { class: "notice" }, "그 파일의 쓰다 만 등록 글은 가져오지 않습니다.") : null,
      el("div", { class: "row" }, some ? button("합치기", bring, "main") : null, button("그만두기", () => { bringing = null; draw(); }))]
      : form({ id: "bring-file" }, look, field("가져올 파일", el("input", { name: "file", type: "file", accept: ".json,application/json", required: true })),
        field("백업의 암호 (암호화 백업만)", el("input", { name: "pass", type: "password", autocomplete: "off" })), el("button", {}, "내용 확인")));
}

function settings() {
  const kept = el("p", { id: "kept" }, "저장 상태를 확인하는 중입니다.");
  const known = navigator.storage?.persisted?.() ?? Promise.resolve(null);
  known.catch(() => null).then(on => { kept.textContent = on ? "브라우저가 이 자료를 함부로 지우지 않기로 했습니다."
    : "브라우저가 공간이 부족할 때 자료를 지울 수 있습니다. 앱을 설치하고 백업하세요."; });
  const file = kind => `life-solver-${kind}-${m.today()}.json`;
  return [el("h2", { class: "title" }, "설정"),
    el("section", { class: "panel" }, el("h3", {}, "백업"), el("p", {}, doc().backedUp ? `마지막 백업: ${when(doc().backedUp)}` : "백업한 적이 없습니다."), kept,
      soft("백업 파일은 지금 암호로 잠겨 있습니다. 휴대폰을 바꾸거나 브라우저 자료를 지운 뒤 이 파일과 암호로 되살립니다."),
      button("암호화 백업 받기", async () => {
        if (await commit(data => { data.backedUp = new Date().toISOString(); })) {
          try { download(await v.backup(), file("backup")); say("백업 파일을 만들었습니다. 내려받아졌는지 확인하세요."); } catch (error) { say(`백업하지 못했습니다: ${error.message}`, true); }
        }
      }, "main"),
      careful("plain", "암호 없이 내보내기", () => { download(new Blob([JSON.stringify(doc(), null, 1)], { type: "application/json" }), file("open")); draw(); say("사진을 뺀 자료를 내보냈습니다. 누구나 읽을 수 있는 파일입니다."); })),
    merging(),
    el("section", { class: "panel" }, el("h3", {}, "잠금"), el("p", {}, "10분 동안 쓰지 않으면 저절로 잠깁니다."), button("지금 잠그기", () => lock())),
    el("section", { class: "panel" }, el("h3", {}, "설치"), el("p", {}, matchMedia("(display-mode: standalone)").matches ? "설치된 앱으로 쓰고 있습니다."
      : offer ? "홈 화면에 앱으로 설치할 수 있습니다." : "브라우저 메뉴에서 '홈 화면에 추가' 또는 '앱 설치'를 누르세요."),
    offer ? button("앱 설치", () => { offer.prompt(); offer = null; draw(); }, "main") : null),
    el("section", { class: "panel" }, el("h3", {}, "한계"), el("ul", {}, ["AI와 자동으로 연결되어 있지 않습니다. 글을 직접 보내고 답을 붙여 넣습니다.",
      "앱을 닫으면 알림이 오지 않습니다. 기한은 휴대폰 캘린더에 넣으세요.", "다른 기기와 자동으로 맞춰지지 않습니다. 백업 파일로 옮깁니다.",
      "연락, 결제, 예약, 의료 조치는 하지 않습니다."].map(t => el("li", {}, t)))),
    careful("erase", "모든 자료 지우기", async () => {
      try { await line; await v.erase(); vault = null; exists = false; location.hash = "home"; draw(); say("이 기기의 자료를 모두 지웠습니다."); }
      catch (error) { say(`지우지 못했습니다: ${error.message}`, true); }
    }),
    el("p", { class: "soft" }, `화면 버전 ${document.documentElement.dataset.version}`)];
}

function draw() {
  for (const url of pictures.splice(0)) URL.revokeObjectURL(url);
  const { view, id } = vault ? place() : {};
  $("tabs").hidden = !vault;
  $("tabs").replaceChildren(...Object.entries(TABS).map(([key, name]) => el("a", { href: `#${key}`, "aria-current": key === view ? "page" : null }, name)));
  const screens = { home, new: () => register(id === "voice"), list: listing, archive: shelf, p: () => detail(id), settings };
  const inside = !vault ? entrance() : (Object.hasOwn(screens, view) ? screens[view] : home)();
  $("view").replaceChildren(...inside.flat(3).filter(Boolean));
  const late = vault ? m.reminders(doc().problems).length : 0;
  if (vault) (late ? navigator.setAppBadge?.(late) : navigator.clearAppBadge?.())?.catch(() => {});
}

/** Keeps an unfinished registration when the user leaves for another app. Nothing is drawn, so typing goes on. */
function keepDraft() {
  const target = $("new"), mine = vault;
  if (!target || !mine) return;
  const draft = typed(target);
  if (!draft.keepOriginal) draft.original = ""; // no consent, not kept
  if (!draft.title && !draft.details) return;
  const run = async () => { if ($("new") === target) await mine.save({ ...mine.doc, draft }).catch(() => {}); };
  line = line.then(run, run);
}
const idle = () => { if (Date.now() - touched > IDLE) lock("오래 쓰지 않아 잠갔습니다."); };
for (const kind of ["pointerdown", "keydown", "input"]) addEventListener(kind, () => { touched = Date.now(); }, { passive: true });
setInterval(idle, 15_000);
document.addEventListener("visibilitychange", () => document.hidden ? keepDraft() : idle());
addEventListener("hashchange", () => { confirmed = bringing = null; opened = new Set(); draw(); scrollTo(0, 0); $("view").focus({ preventScroll: true }); });
addEventListener("beforeinstallprompt", event => { event.preventDefault(); offer = event; if (vault && place().view === "settings") draw(); });
addEventListener("appinstalled", () => { offer = null; });

try { exists = await v.exists(); draw(); }
catch { $("view").replaceChildren(el("p", { class: "notice" }, "이 브라우저에서는 자료를 저장할 수 없습니다. 시크릿 창이면 일반 창에서 여세요.")); }
navigator.serviceWorker?.register("sw.js").catch(() => {}); // without it the app still works online
