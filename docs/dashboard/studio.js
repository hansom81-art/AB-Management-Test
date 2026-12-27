// DESIGN STUDIO (#250): say or type what to change, see it next to the original, undo it, keep versions, approve it.
// The original is taken from the DESIGN VAULT and only used after its bytes gave the registered SHA-256.
import { COLORS, LIMITS, PAINT, Refused, WORDS, clean, decode, digest, finish, open, render, guard, valueOf } from "./studio-engine.js";
import { COLOR_NAME, apply, describe, understand } from "./studio-words.js";
import { SVG_KEYS, finishSvg, openSvg } from "./studio-svg.js";
import { el, svg } from "./dom.js";

const REPO = "hansom81-art/AB-Management-Test", RAW = `https://raw.githubusercontent.com/${REPO}/main/`;
const FILE = /^design\/approved\/[\w.-]+\.png$/, KEEP = "nexus-studio", MOST = 40;
const NAME = { nexus: "NEXUS", "ab-workspace": "AB WORKSPACE", bch: "BCH" }, ASSET = { logo: "로고" };
const STEP = { light: 5, sat: 10, thick: .5, scale: 5, dx: 5, dy: 5, space: 2 }, UNIT = { light: "%", sat: "%", thick: "px", scale: "%", dx: "px", dy: "px", space: "px" };
const $ = id => document.getElementById(id);
const say = (text, bad = false) => { $("said").textContent = text; $("said").className = bad ? "failed" : ""; };

let items = [], book = {}; // the registered originals and their parts
let now = null; // { id, sha256, design, isSvg, name, bytes }
let past = [{}], at = 0, chosen = null, made = null, turn = 0;

// --- What stays on this device: the numbers only, never a picture --------------------------------------------------------

function kept() {
  try { const all = JSON.parse(localStorage.getItem(KEEP)); return { work: all?.work ?? {}, versions: Array.isArray(all?.versions) ? all.versions : [], voice: all?.voice === true }; } catch { return { work: {}, versions: [], voice: false }; }
}
function keep(change) {
  const all = kept();
  change(all);
  try { localStorage.setItem(KEEP, JSON.stringify(all)); return true; } catch { return false; }
}

// --- Opening -------------------------------------------------------------------------------------------------------------

async function read(path, options) {
  const reply = await fetch(RAW + path, { ...options, credentials: "omit", signal: AbortSignal.timeout(20e3) });
  if (!reply.ok) throw new Error(`HTTP ${reply.status}`);
  return reply;
}
const registered = item => item.state === "approved" && FILE.test(item.file ?? "") && book[item.id]?.sha256 === item.sha256;

async function start() {
  try {
    [items, book] = await Promise.all(["design/approved.json", "design/regions.json"].map(async p => (await read(p, { cache: "no-cache" })).json()));
  } catch {
    state("승인본 목록을 읽지 못했습니다. 연결을 확인하고 다시 여세요. 내 파일은 열 수 있습니다.", true);
    return;
  }
  const list = items.filter(registered);
  $("pick").replaceChildren(...list.map(i => el("option", { value: i.id }, `${NAME[i.project] ?? i.project} ${ASSET[i.asset] ?? i.asset} · 버전 ${i.version}`)));
  $("pick").disabled = !list.length;
  const asked = decodeURIComponent(location.hash.slice(1));
  if (asked && !list.some(i => i.id === asked)) return state(`${asked}은 아직 부분이 등록되지 않아 여기서 고칠 수 없습니다. 다른 원본을 고르세요.`, true);
  if (!list.length) return state("고칠 수 있게 등록된 원본이 없습니다.", true);
  $("pick").value = asked || list[0].id;
  await pick();
}
function state(text, bad = false) { $("state").textContent = text; $("state").className = bad ? "small failed" : "small"; }

async function pick() {
  const item = items.find(i => i.id === $("pick").value), mine = ++turn;
  $("work").hidden = true;
  state("원본을 불러와 대조하는 중입니다.");
  try {
    const bytes = new Uint8Array(await (await read(item.file)).arrayBuffer()), sha = await digest(bytes);
    if (mine !== turn) return;
    if (sha !== item.sha256) return state("파일이 승인된 원본과 다릅니다. 열지 않습니다.", true);
    await use({ id: item.id, sha256: sha, name: `${item.project}-${item.asset}`, bytes, design: open(await decode(bytes), book[item.id]) }, mine);
    if (mine === turn) state(`현재 승인본 · ${item.approved_on} 승인 · 방금 원본과 대조함`);
  } catch (error) { if (mine === turn) state(error instanceof Refused ? error.message : "원본을 열지 못했습니다. 다른 이미지로 대신하지 않습니다.", true); }
}

async function local(file) {
  const mine = ++turn;
  $("work").hidden = true;
  state("파일을 여는 중입니다.");
  try {
    if (file.size > 30e6) throw new Refused("파일이 너무 큽니다. 30MB까지 엽니다");
    const bytes = new Uint8Array(await file.arrayBuffer()), sha = await digest(bytes), isSvg = /svg/.test(file.type) || /\.svg$/i.test(file.name);
    const item = items.find(i => registered(i) && i.sha256 === sha);
    const design = isSvg ? await openSvg(bytes) : open(await decode(bytes), item ? book[item.id] : null);
    await use({ id: item?.id ?? null, sha256: sha, name: file.name.replace(/\.\w+$/, ""), bytes, design, isSvg }, mine);
    if (mine === turn) state(item ? `현재 승인본과 같은 파일입니다: ${item.id}` : `등록되지 않은 파일입니다. 고치고 저장할 수 있지만 승인본은 아닙니다. SHA-256 ${sha}`);
  } catch (error) { if (mine === turn) state(error instanceof Refused ? error.message : "파일을 열지 못했습니다.", true); }
}

async function use(next, mine) {
  if (mine !== turn) return;
  now = next;
  chosen = null;
  let before = {};
  try { before = clean(kept().work[now.sha256] ?? {}, now.design.parts); } catch { /* numbers of an earlier release: start again */ }
  past = Object.keys(before).length ? [{}, before] : [{}];
  at = past.length - 1;
  $("before").querySelector(".frame").replaceChildren(now.isSvg ? shown(now.bytes) : canvas(now.design.picture));
  $("work").hidden = false;
  if (!await draw() && at) { past = [{}]; at = 0; await draw(); }
  say(at ? "지난번에 고치던 곳부터 이어집니다." : "");
  view("after");
  buttons();
}

// --- Showing -------------------------------------------------------------------------------------------------------------

function canvas({ width, height, step, data }) {
  const node = el("canvas", { width, height }), out = new ImageData(width, height);
  for (let i = 0, j = 0; i < data.length; i += step, j += 4) { out.data[j] = data[i]; out.data[j + 1] = data[i + 1]; out.data[j + 2] = data[i + 2]; out.data[j + 3] = step === 4 ? data[i + 3] : 255; }
  node.getContext("2d").putImageData(out, 0, 0);
  return node;
}
let urls = [];
function shown(bytes) {
  const url = URL.createObjectURL(new Blob([bytes], { type: "image/svg+xml" }));
  urls.push(url);
  while (urls.length > 6) URL.revokeObjectURL(urls.shift());
  return el("img", { src: url, alt: "" });
}

/** Draws the numbers at `at`. False: they cannot be drawn, and the reason was said. */
async function draw() {
  const recipe = past[at], mine = turn;
  let result;
  try {
    if (now.isSvg) result = await finishSvg(now.design, recipe);
    else { result = render(now.design, recipe); result.check = guard(now.design.picture, result.picture, result.allowed); }
    if (result.check.outside) throw new Refused("지정하지 않은 부분이 바뀌어 적용하지 않았습니다");
  } catch (error) {
    say(error instanceof Refused ? `${error.message}.` : "그림을 만들지 못했습니다. 이전 상태를 유지합니다.", true);
    return false;
  }
  if (mine !== turn) return true;
  made = result;
  const picture = now.isSvg ? shown(result.bytes) : canvas(result.picture);
  picture.setAttribute("aria-label", "결과");
  $("after").querySelector(".frame").replaceChildren(picture);
  mark();
  const lines = describe(result.recipe, now.design.parts), changed = lines.length > 0;
  $("summary").replaceChildren(...(changed ? lines : ["아직 바꾼 것이 없습니다."]).map(l => el("li", {}, l)));
  $("proof").textContent = !changed ? "" : now.isSvg ? `바뀐 요소 ${result.check.inside}개 · 다른 레이어의 변화 0개`
    : `바뀐 픽셀 ${result.check.inside.toLocaleString("ko-KR")}개 · 지정하지 않은 부분에서 바뀐 픽셀 ${result.check.outside}개`;
  keep(all => {
    if (changed) all.work[now.sha256] = result.recipe; else delete all.work[now.sha256];
    for (const old of Object.keys(all.work).slice(0, -20)) delete all.work[old];
  });
  buttons();
  return true;
}
function mark() {
  $("after").querySelector(".frame svg")?.remove();
  const box = made?.boxes?.[chosen];
  if (!box) return;
  const { width, height } = now.design.picture;
  $("after").querySelector(".frame").append(svg("svg", { viewBox: `0 0 ${width} ${height}`, "aria-hidden": "true" },
    svg("rect", { x: box[0] - 6, y: box[1] - 6, width: box[2] - box[0] + 12, height: box[3] - box[1] + 12, rx: 6 })));
}
function view(name) {
  $("stage").dataset.view = name;
  for (const one of ["after", "before", "both"]) $(`view-${one}`).setAttribute("aria-pressed", String(one === name));
}

function buttons() {
  const recipe = past[at], changed = Object.keys(made?.recipe ?? {}).length > 0;
  $("undo").disabled = at === 0;
  $("redo").disabled = at === past.length - 1;
  $("reset").disabled = $("save").disabled = $("download").disabled = !changed;
  $("approve").disabled = !changed || !now.id;
  $("approve-note").textContent = now.id ? (changed ? "승인하기 전에는 앱에 아무것도 바뀌지 않습니다." : "") : "등록된 승인본이 아니어서 배포를 요청할 수 없습니다. 먼저 원본을 보관함에 두고 승인본으로 등록해야 합니다.";
  $("parts").replaceChildren(...now.design.parts.map(p => {
    const one = el("button", { type: "button" }, p.label);
    one.setAttribute("aria-pressed", String(p.name === chosen));
    one.addEventListener("click", () => choose(p.name === chosen ? null : p.name));
    return one;
  }));
  const part = now.design.parts.find(p => p.name === chosen);
  $("controls").replaceChildren(...(part ? controls(part, recipe) : []));
  const mine = kept().versions.filter(v => v.sha256 === now.sha256);
  $("no-versions").hidden = mine.length > 0;
  $("versions").replaceChildren(...mine.slice().reverse().map(v => {
    const back = el("button", { type: "button" }, "불러오기"), gone = el("button", { type: "button" }, "삭제");
    back.addEventListener("click", () => change(v.recipe, `${v.name}을 불러왔습니다.`));
    gone.addEventListener("click", () => { keep(all => { all.versions = all.versions.filter(o => o.at !== v.at); }); buttons(); say(`${v.name}을 지웠습니다.`); });
    return el("li", {}, el("span", {}, el("b", {}, v.name), el("br"), el("span", { className: "small" }, v.lines.join(" / "))), back, gone);
  }));
}

function controls(part, recipe) {
  const keys = now.isSvg ? SVG_KEYS : Object.keys(LIMITS).filter(k => (part.free || ["light", "sat"].includes(k)) && (k !== "space" || part.pieces?.length > 1));
  const color = valueOf(recipe, part.name, "color"), text = next => `적용했습니다. ${describe(next, [part]).join("") || `${part.label}: 원본 그대로`}`;
  const set = (key, value) => change(last => apply(last, [{ part: part.name, key, to: value }]), text);
  const nudge = (key, by) => change(last => apply(last, [{ part: part.name, key, to: Math.min(LIMITS[key][1], Math.max(LIMITS[key][0], valueOf(last, part.name, key) + by)) }]), text);
  const dots = Object.keys(PAINT).filter(n => part.free || n in COLORS).map(n => {
    const dot = el("button", { type: "button", className: "dot" }, svg("svg", { viewBox: "0 0 30 30", "aria-hidden": "true" }, svg("circle", { cx: 15, cy: 15, r: 13, fill: PAINT[n] })));
    dot.setAttribute("aria-label", COLOR_NAME[n]);
    dot.setAttribute("aria-pressed", String(color === n));
    dot.addEventListener("click", () => set("color", color === n ? null : n));
    return dot;
  });
  const own = el("input", { type: "color", value: /^#/.test(color ?? "") ? color : PAINT[color] ?? "#c81e1e" });
  own.setAttribute("aria-label", "색 직접 고르기");
  own.addEventListener("change", () => set("color", own.value.toLowerCase()));
  return [el("div", { className: "colors" }, el("span", {}, part.free ? "색" : "색 (명암은 그대로)"), ...dots, own), ...keys.map(key => {
    const value = valueOf(recipe, part.name, key), [low, high] = LIMITS[key];
    const field = el("input", { type: "number", id: `set-${key}`, value, min: low, max: high, step: key === "thick" ? .5 : 1 }), less = el("button", { type: "button" }, "−"), more = el("button", { type: "button" }, "+");
    less.setAttribute("aria-label", `${WORDS[key]} 줄이기`);
    more.setAttribute("aria-label", `${WORDS[key]} 늘리기`);
    less.addEventListener("click", () => nudge(key, -STEP[key]));
    more.addEventListener("click", () => nudge(key, STEP[key]));
    field.addEventListener("change", () => { if (field.value === "" || !Number.isFinite(field.valueAsNumber)) field.value = value; else set(key, field.valueAsNumber); });
    return el("div", { className: "row" }, el("label", { htmlFor: field.id }, `${WORDS[key]} (${UNIT[key]})`), less, field, more);
  })];
}
function choose(name) { chosen = name; mark(); buttons(); }

// --- Changing ------------------------------------------------------------------------------------------------------------

let busy = Promise.resolve();
/** One change after the other, each from what the one before left. What cannot be drawn is not kept. */
function change(wish, text) {
  busy = busy.then(async () => {
    const mine = turn;
    let next;
    try { next = clean(typeof wish === "function" ? wish(past[at]) : wish, now.design.parts); } catch (error) { say(`${error.message}.`, true); buttons(); return; }
    if (JSON.stringify(next) === JSON.stringify(made.recipe)) { say("바뀐 것이 없습니다. 이미 그 상태입니다."); buttons(); return; }
    say("적용하는 중입니다.");
    await new Promise(done => setTimeout(done, 30)); // lets the words appear before the work begins
    if (mine !== turn) return;
    const before = [past, at];
    past = [...past.slice(0, at + 1), next].slice(-MOST);
    at = past.length - 1;
    if (await draw()) { say(typeof text === "function" ? text(next) : text); if ($("stage").dataset.view === "before") view("after"); } else { [past, at] = before; buttons(); }
  });
  return busy;
}
function step(by) {
  busy = busy.then(async () => {
    if (at + by < 0 || at + by >= past.length) return say(by < 0 ? "되돌릴 것이 없습니다." : "다시 할 것이 없습니다.");
    at += by;
    await draw();
    say(by < 0 ? "한 단계 되돌렸습니다." : "다시 적용했습니다.");
  });
  return busy;
}
function save() {
  if ($("save").disabled) return say("저장할 변경이 없습니다.");
  const time = new Date(), name = `버전 ${time.toLocaleString("ko-KR", { month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" })}`;
  const done = keep(all => { all.versions = [...all.versions, { sha256: now.sha256, at: time.getTime(), name, recipe: made.recipe, lines: describe(made.recipe, now.design.parts) }].slice(-50); });
  buttons();
  say(done ? `${name}을 이 기기에 저장했습니다.` : "이 기기에 저장하지 못했습니다. 이미지로 저장하세요.", !done);
}

function command(sentence) {
  if (!now) return undefined;
  const wish = understand(sentence, now.design.parts, chosen);
  if (wish.ask) return say(wish.ask, true);
  if (wish.select) { choose(wish.select); return say(`${now.design.parts.find(p => p.name === chosen).label}을(를) 골랐습니다. 어떻게 바꿀까요?`); }
  if (wish.commands) return { undo: () => step(-1), redo: () => step(1), reset: () => change({}, "원본으로 되돌렸습니다. 되돌리기로 취소할 수 있습니다."), save,
    compare: () => { view("both"); say("원본과 나란히 놓았습니다."); }, approve: ask }[wish.commands[0]]();
  chosen = wish.changes.at(-1).part;
  return change(recipe => apply(recipe, wish.changes), next => `적용했습니다. ${describe(next, now.design.parts.filter(p => wish.changes.some(c => c.part === p.name))).join(" / ")}`);
}

// --- Voice: asked for once, and only while the button is on ------------------------------------------------------------------

const Hearing = window.SpeechRecognition ?? window.webkitSpeechRecognition;
let ear = null;
function listen() {
  if (ear) return ear.stop();
  if (!Hearing) { $("words").focus(); return say("이 브라우저는 말하기 버튼을 지원하지 않습니다. 자판의 마이크로 말하면 같은 결과가 나옵니다.", true); }
  if (!kept().voice) { $("consent").hidden = false; return undefined; }
  ear = new Hearing();
  Object.assign(ear, { lang: "ko-KR", interimResults: true, maxAlternatives: 1, continuous: false });
  let final = "", failed = false;
  ear.onresult = event => {
    const heard = [...event.results].map(r => r[0].transcript).join(" ");
    $("words").value = heard;
    if ([...event.results].every(r => r.isFinal)) final = heard;
  };
  ear.onerror = event => {
    failed = true;
    say({ "not-allowed": "마이크를 쓸 수 없습니다. 브라우저의 사이트 설정에서 마이크를 허용하거나 자판의 마이크를 쓰세요.", "no-speech": "들린 말이 없습니다. 다시 눌러 말씀하세요.", network: "음성 인식 서비스에 연결하지 못했습니다. 자판의 마이크를 쓰세요." }[event.error] ?? "말을 알아듣지 못했습니다. 다시 하거나 글로 적으세요.", true);
  };
  ear.onend = () => {
    ear = null;
    $("mic").textContent = "말하기"; $("mic").className = "";
    if (final) command(final); else if (!failed) say("들은 말이 끝나지 않았습니다. 글을 확인하고 적용을 누르세요.");
  };
  try { ear.start(); } catch { ear = null; return say("말하기를 시작하지 못했습니다. 글로 적으세요.", true); }
  $("mic").textContent = "듣는 중"; $("mic").className = "on";
  return say("듣고 있습니다. 예: 글자를 10픽셀 아래로");
}

// --- Files and approval --------------------------------------------------------------------------------------------------------

/** The finished file, checked again from its bytes. */
async function result() {
  const mine = turn, recipe = made.recipe, done = now.isSvg ? made : await finish(now.design, recipe);
  if (mine !== turn || recipe !== made.recipe) throw new Refused("그 사이에 바뀌었습니다. 다시 누르세요");
  return done;
}
const file = (bytes, name) => new File([bytes], `${name}.${now.isSvg ? "svg" : "png"}`, { type: now.isSvg ? "image/svg+xml" : "image/png" });
async function out(job) {
  try { await job(); } catch (error) { if (error.name !== "AbortError") say(error instanceof Refused ? `${error.message}.` : "파일을 내보내지 못했습니다.", true); }
}
const download = () => out(async () => {
  const done = await result(), url = URL.createObjectURL(file(done.bytes, "x")), name = `시안-승인전-${now.name}-${done.sha256.slice(0, 8)}`;
  el("a", { href: url, download: `${name}.${now.isSvg ? "svg" : "png"}` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60e3);
  say(`저장했습니다. SHA-256 ${done.sha256}`);
});
/** The phone's own share window: Drive is one tap away, and the original's bytes stay exactly as they are. */
const share = () => out(async () => {
  const changed = Object.keys(made.recipe).length, done = changed ? await result() : null;
  await navigator.share({ files: [done ? file(done.bytes, `시안-승인전-${now.name}-${done.sha256.slice(0, 8)}`) : file(now.bytes, now.name)] });
});

export function request(id, sha, recipe, lines, done, day) {
  const order = { v: 1, parent: id, parent_sha256: sha, recipe, sha256: done.sha256 };
  const title = `[DESIGN STUDIO] ${id.split("@")[0]} 최종 승인본 적용`;
  const body = [`사용자가 DESIGN STUDIO에서 원본과 결과를 비교하고 이 결과를 최종 승인했다. 승인 날짜: ${day}`, "",
    `- 원본: ${id}`, ...lines.map(l => `- ${l}`), `- 승인한 결과의 SHA-256: ${done.sha256}`, `- 지정하지 않은 부분에서 바뀐 픽셀: ${done.check.outside}`, "",
    "할 일: `docs/design-studio.md`의 \"화면에서 온 승인\" 순서대로 같은 결과를 다시 만들어 해시를 대조하고, 승인본 등록과 앱 아이콘 적용, 배포된 주소 확인까지 한다. 해시가 다르면 적용하지 않는다.", "",
    "```json", JSON.stringify(order), "```", "", "결과 보고는 3줄로만 작성: ① 한 일 ② 확인 결과 ③ 남은 문제나 내가 결정할 것."].join("\n");
  return `https://github.com/${REPO}/issues/new?title=${encodeURIComponent(title)}&body=${encodeURIComponent(body)}`;
}
const ask = () => out(async () => {
  if ($("approve").disabled) return say(now.id ? "승인할 변경이 없습니다." : "등록된 승인본이 아니어서 배포를 요청할 수 없습니다.", true);
  say("결과 파일을 만들어 다시 대조하는 중입니다.");
  await new Promise(done => setTimeout(done, 30));
  const done = await result(), lines = describe(done.recipe, now.design.parts);
  const day = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" }).format(new Date());
  const figure = (picture, word) => el("figure", {}, el("div", { className: "frame" }, canvas(picture)), el("figcaption", {}, word));
  $("confirm-pair").replaceChildren(figure(now.design.picture, "원본"), figure(done.picture, "결과"));
  $("confirm-list").replaceChildren(...lines.map(l => el("li", {}, l)), el("li", {}, `지정하지 않은 부분에서 바뀐 픽셀 ${done.check.outside}개`));
  $("confirm-yes").href = request(now.id, now.sha256, done.recipe, lines, done, day);
  say("");
  $("confirm").showModal();
  return undefined;
});

$("pick").addEventListener("change", pick);
$("file").addEventListener("change", event => { const one = event.target.files[0]; if (one) local(one); event.target.value = ""; });
for (const one of ["after", "before", "both"]) $(`view-${one}`).addEventListener("click", () => view(one));
$("ask").addEventListener("submit", event => { event.preventDefault(); command($("words").value); });
$("mic").addEventListener("click", listen);
$("consent-yes").addEventListener("click", () => { $("consent").hidden = true; if (keep(all => { all.voice = true; })) listen(); else say("이 기기에 동의를 저장하지 못해 말하기를 시작하지 않았습니다. 자판의 마이크를 쓰세요.", true); });
$("consent-no").addEventListener("click", () => { $("consent").hidden = true; $("words").focus(); });
$("undo").addEventListener("click", () => step(-1));
$("redo").addEventListener("click", () => step(1));
$("reset").addEventListener("click", () => change({}, "원본으로 되돌렸습니다. 되돌리기로 취소할 수 있습니다."));
$("save").addEventListener("click", save);
$("download").addEventListener("click", download);
$("share").addEventListener("click", share);
$("approve").addEventListener("click", ask);
$("confirm-no").addEventListener("click", () => $("confirm").close());
$("confirm-yes").addEventListener("click", () => { $("confirm").close(); say("GitHub에서 Create를 누르면 승인이 끝납니다. 진행은 NEXUS에 나옵니다."); });
$("after").addEventListener("click", event => {
  if (event.target.tagName !== "CANVAS") return;
  const box = event.target.getBoundingClientRect(), x = (event.clientX - box.left) / box.width * now.design.picture.width, y = (event.clientY - box.top) / box.height * now.design.picture.height;
  const area = b => (b[2] - b[0]) * (b[3] - b[1]);
  const hit = now.design.parts.filter(p => { const b = made.boxes[p.name]; return x >= b[0] - 8 && x <= b[2] + 8 && y >= b[1] - 8 && y <= b[3] + 8; }).sort((a, b) => area(made.boxes[a.name]) - area(made.boxes[b.name]))[0];
  choose(hit?.name ?? null); // the smallest one under the finger
});
$("share").hidden = !navigator.canShare?.({ files: [new File([new Uint8Array(1)], "x.png", { type: "image/png" })] });
start();
