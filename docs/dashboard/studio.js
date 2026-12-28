// DESIGN STUDIO (#250): say or type what to change, see it next to the original, undo it, keep versions, approve it.
// The original is taken from the DESIGN VAULT and only used after its bytes gave the registered SHA-256.
import { LIMITS, Refused, WORDS, clean, decode, digest, finish, mark as marked, nameable, open, outline, render, guard, sketch, valueOf } from "./studio-engine.js";
import { apply, describe, understand } from "./studio-words.js";
import { SVG_KEYS, finishSvg, openSvg } from "./studio-svg.js";
import { isColor, picker } from "./studio-color.js";
import { el, svg } from "./dom.js";

const REPO = "hansom81-art/AB-Management-Test", RAW = `https://raw.githubusercontent.com/${REPO}/main/`;
const FILE = /^design\/approved\/[\w.-]+\.(png|webp)$/, COPY = /^design\/editable\/[\w.-]+\.png$/, KEEP = "nexus-studio", MOST = 40;
const NAME = { nexus: "NEXUS", "ab-workspace": "AB WORKSPACE", bch: "BCH" }, ASSET = { logo: "로고" };
const STEP = { light: 5, sat: 10, thick: .5, scale: 5, dx: 5, dy: 5, space: 2 }, UNIT = { light: "%", sat: "%", thick: "px", scale: "%", dx: "px", dy: "px", space: "px" };
const $ = id => document.getElementById(id);
const say = (text, bad = false) => { $("said").textContent = text; $("said").className = bad ? "failed" : ""; };

let items = [], book = {}; // the registered originals and their parts
let now = null; // { id, sha256, picture, entry, areas, design, isSvg, name, bytes }
let past = [{}], at = 0, chosen = null, made = null, turn = 0, last = null; // last: the sentence before, for "조금 더" and "아니"

const RECENT = 12, LOVED = 24;
const colors = list => (Array.isArray(list) ? list.filter(isColor) : []);
// --- What stays on this device: the numbers only, never a picture --------------------------------------------------------

function kept() {
  try { const all = JSON.parse(localStorage.getItem(KEEP)); return { work: all?.work ?? {}, areas: all?.areas ?? {}, versions: Array.isArray(all?.versions) ? all.versions : [], voice: all?.voice === true, recent: colors(all?.recent), loved: colors(all?.loved) }; } catch { return { work: {}, areas: {}, versions: [], voice: false, recent: [], loved: [] }; }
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
/** The bytes, only if they are the registered ones. */
async function exact(path, sha256, form) {
  if (!form.test(path)) throw new Refused("등록된 파일의 위치가 올바르지 않습니다");
  const bytes = new Uint8Array(await (await read(path)).arrayBuffer());
  if (await digest(bytes) !== sha256) throw new Refused("파일이 승인된 원본과 다릅니다. 열지 않습니다");
  return bytes;
}

async function start() {
  try {
    [items, book] = await Promise.all(["design/approved.json", "design/regions.json"].map(async p => (await read(p, { cache: "no-cache" })).json()));
  } catch {
    state("승인본 목록을 읽지 못했습니다. 연결을 확인하고 다시 여세요. 내 사진과 파일은 열 수 있습니다.", true);
    return;
  }
  // The same list that the DESIGN VAULT and the icons of the apps come from: one card for each approved logo.
  const list = items.filter(i => i.state === "approved" && i.asset === "logo" && i.sha256);
  $("originals").replaceChildren(...list.map(item => {
    const place = el("span", { className: "thumb" }), card = el("button", { type: "button", id: `card-${item.project}`, disabled: !registered(item) }, place, el("b", {}, NAME[item.project] ?? item.project), el("span", { className: "small" }, `버전 ${item.version}`));
    card.setAttribute("aria-pressed", "false");
    card.addEventListener("click", () => pick(item));
    if (!FILE.test(item.file ?? "")) place.textContent = "원본 미확보";
    else exact(item.file, item.sha256, FILE).then(bytes => place.replaceChildren(el("img", { src: URL.createObjectURL(new Blob([bytes], { type: /webp$/.test(item.file) ? "image/webp" : "image/png" })), alt: "" })), () => { place.textContent = "원본 확인 실패"; });
    return card;
  }));
  if (now || turn) return; // a file of one's own was opened meanwhile
  const asked = decodeURIComponent(location.hash.slice(1)), able = list.filter(registered), first = asked ? able.find(i => i.id === asked) : able[0];
  if (first) await pick(first);
  else state(asked ? `${asked}은 여기서 고칠 수 있는 현재 승인본이 아닙니다. 다른 원본을 고르세요.` : "고칠 수 있게 등록된 원본이 없습니다.", true);
}
function state(text, bad = false) { $("state").textContent = text; $("state").className = bad ? "small failed" : "small"; }
function press(id) { for (const card of $("originals").children) card.setAttribute("aria-pressed", String(card.id === id)); }

async function pick(item, note = "") {
  const mine = ++turn, entry = book[item.id];
  $("work").hidden = true;
  press(`card-${item.project}`);
  state("원본을 불러와 대조하는 중입니다.");
  try {
    const [bytes, copy] = await Promise.all([exact(item.file, item.sha256, FILE), entry.pixels ? exact(entry.pixels.file, entry.pixels.sha256, COPY) : null]);
    const picture = await decode(copy ?? bytes);
    if (mine !== turn) return;
    await use({ id: item.id, sha256: item.sha256, name: `${item.project}-${item.asset}`, type: /webp$/.test(item.file) ? "webp" : "png", bytes, picture, entry }, mine);
    if (mine === turn) state(`${note}현재 승인본 · ${item.approved_on} 승인 · 방금 원본과 대조함`);
  } catch (error) { if (mine === turn) state(error instanceof Refused ? `${error.message}.` : "원본을 열지 못했습니다. 다른 이미지로 대신하지 않습니다.", true); }
}

// --- A picture of one's own: opening it never depends on whether its parts can be found -----------------------------------------

const MOST_PIXELS = 5e6; // enough for a screen of any phone; a photo of 50 million would stop the page
const starts = (bytes, text, at = 0) => [...text].every((c, i) => bytes[at + i] === c.charCodeAt(0));
/** What the file is, by its bytes. Names and types from the gallery are often wrong. */
function sort(bytes) {
  if (starts(bytes, "PNG", 1)) return "png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return "jpg";
  if (starts(bytes, "RIFF") && starts(bytes, "WEBP", 8)) return "webp";
  if (starts(bytes, "ftyp", 4)) return /avif|avis/.test(String.fromCharCode(...bytes.subarray(8, 32))) ? "avif" : "heic";
  if (/<svg\b/i.test(new TextDecoder().decode(bytes.subarray(0, 4000)))) return "svg";
  return "";
}
/** The browser opens what it knows, turns a photo upright, and a large one is made smaller. */
async function photo(bytes, kind) {
  const url = URL.createObjectURL(new Blob([bytes], { type: { jpg: "image/jpeg", "": "" }[kind] ?? `image/${kind}` })), image = new Image();
  try {
    await new Promise((done, fail) => { image.onload = done; image.onerror = fail; image.src = url; });
    const wide = image.naturalWidth, high = image.naturalHeight, by = Math.min(1, Math.sqrt(MOST_PIXELS / (wide * high)));
    if (!wide || !high) throw new Error("empty");
    const width = Math.max(1, Math.floor(wide * by)), height = Math.max(1, Math.floor(high * by)), node = el("canvas", { width, height }), pen = node.getContext("2d", { willReadFrequently: true });
    pen.imageSmoothingQuality = "high";
    pen.drawImage(image, 0, 0, width, height);
    const all = pen.getImageData(0, 0, width, height).data, clear = all.some((v, i) => i % 4 === 3 && v !== 255), step = clear ? 4 : 3, data = new Uint8Array(width * height * step);
    for (let i = 0, j = 0; i < all.length; i += 4, j += step) for (let k = 0; k < step; k++) data[j + k] = all[i + k];
    return { picture: { width, height, step, data }, note: by < 1 ? `${wide}×${high}을 ${width}×${height}로 줄여 열었습니다. ` : "" };
  } catch {
    throw new Refused(kind === "heic" ? "HEIC 사진은 이 브라우저가 열지 못합니다. 갤러리에서 JPG로 저장하거나, 화면을 캡처해 그 그림을 고르세요"
      : kind ? "사진이 손상됐거나 이 브라우저가 열지 못하는 형식입니다" : "이미지 파일이 아닙니다. JPG, PNG, WebP, SVG를 고르세요");
  } finally { URL.revokeObjectURL(url); }
}

async function local(file) {
  const mine = ++turn;
  $("work").hidden = true;
  press("");
  state(`고른 파일: ${file.name}. 여는 중입니다.`);
  try {
    if (file.size > 80e6) throw new Refused("파일이 너무 큽니다. 80MB까지 엽니다");
    let bytes;
    try { bytes = new Uint8Array(await file.arrayBuffer()); } catch { throw new Refused("고른 사진을 읽지 못했습니다. 클라우드에만 있는 사진이면 갤러리에서 먼저 기기에 저장한 뒤 다시 고르세요"); }
    if (!bytes.length) throw new Refused("빈 파일입니다. 클라우드에만 있는 사진이면 먼저 기기에 저장하세요");
    const sha = await digest(bytes), kind = sort(bytes);
    if (mine !== turn) return;
    const item = items.find(i => registered(i) && i.sha256 === sha);
    if (item) return await pick(item, `현재 승인본과 같은 파일입니다: ${item.id}. `);
    const next = { id: null, sha256: sha, name: file.name.replace(/\.\w+$/, ""), type: kind, bytes, entry: null, isSvg: kind === "svg" };
    let note = "";
    if (next.isSvg) next.design = await openSvg(bytes);
    else {
      try { if (kind !== "png" || new DataView(bytes.buffer).getUint32(16) * new DataView(bytes.buffer).getUint32(20) > MOST_PIXELS) throw new Refused("photo"); next.picture = await decode(bytes); } // exactly the pixels of the file, where that is possible
      catch { ({ picture: next.picture, note } = await photo(bytes, kind)); }
    }
    await use(next, mine);
    if (mine === turn) state(`고른 파일: ${file.name}. ${note}등록되지 않은 파일입니다. 고치고 저장할 수 있지만 승인본은 아닙니다. SHA-256 ${sha.slice(0, 12)}…`);
  } catch (error) { if (mine === turn) state(`${file.name}: ${error instanceof Refused ? error.message : "파일을 열지 못했습니다"}.`, true); }
}

async function use(next, mine) {
  if (mine !== turn) return;
  now = next;
  now.areas = {};
  chosen = null; last = null;
  $("talk").replaceChildren(); $("maybe").replaceChildren();
  stopMarking();
  if (!now.isSvg) {
    try { now.design = open(now.picture, now.entry, kept().areas[now.sha256] ?? {}); now.areas = kept().areas[now.sha256] ?? {}; } catch { now.design = open(now.picture, now.entry); }
  }
  $("marking").hidden = Boolean(now.isSvg);
  $("why").textContent = now.design.note ? `${now.design.note}. 고칠 곳을 손가락으로 지정하면 바로 고칠 수 있습니다.` : "목록에 없는 곳을 고치려면 그림에서 직접 지정하세요. 지정한 곳은 색, 밝기, 진하기를 바꿀 수 있습니다.";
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
  show(result);
  const lines = describe(result.recipe, now.design.parts), changed = lines.length > 0;
  $("summary").replaceChildren(...(changed ? lines : ["아직 바꾼 것이 없습니다."]).map(l => el("li", {}, l)));
  $("proof").textContent = !changed ? "" : now.isSvg ? `바뀐 요소 ${result.check.inside}개 · 다른 레이어의 변화 0개`
    : `바뀐 픽셀 ${result.check.inside.toLocaleString("ko-KR")}개 · 지정하지 않은 부분에서 바뀐 픽셀 ${result.check.outside}개`;
  keep(all => {
    if (changed) all.work[now.sha256] = result.recipe; else delete all.work[now.sha256];
    if (Object.keys(now.areas).length) all.areas[now.sha256] = now.areas; else delete all.areas[now.sha256];
    for (const list of [all.work, all.areas]) for (const old of Object.keys(list).slice(0, -20)) delete list[old];
  });
  buttons();
  return true;
}
/** `early`: a colour under the finger. It is only looked at; saving and approval use `made`. */
function show(result, early = false) {
  const picture = now.isSvg ? shown(result.bytes) : canvas(result.picture), small = $("pick-view"), box = chosen && made?.boxes?.[chosen];
  picture.setAttribute("aria-label", early ? "미리보기" : "결과");
  $("after").querySelector(".frame").replaceChildren(picture);
  $("after").querySelector("figcaption").textContent = early ? "미리보기 · 아직 적용 전" : "결과 · 승인 전";
  // Next to the wheel as well: on a phone the large picture is out of sight there.
  if (now.isSvg) small.replaceChildren(picture.cloneNode());
  else if (box) {
    const { width, height } = now.design.picture, size = result.picture.width / width, by = Math.max(8, Math.round(Math.max(box[2] - box[0], box[3] - box[1]) * .08)), x = Math.max(0, box[0] - by), y = Math.max(0, box[1] - by);
    const w = Math.min(width, box[2] + by) - x, h = Math.min(height, box[3] + by) - y, less = Math.min(1, 360 / Math.max(w, h)), node = el("canvas", { width: Math.max(1, Math.round(w * less)), height: Math.max(1, Math.round(h * less)) });
    node.getContext("2d").drawImage(picture, x * size, y * size, w * size, h * size, 0, 0, node.width, node.height);
    small.replaceChildren(node);
  } else small.replaceChildren();
  frame();
}
let wanted = null, looking = false;
/** Only the newest colour is drawn: a slow phone skips the ones in between. */
async function preview(color) {
  wanted = color;
  if (looking) return;
  looking = true;
  while (wanted) {
    await new Promise(done => setTimeout(done, 0));
    const one = wanted, mine = turn, part = chosen;
    wanted = null;
    if (!one || !part) continue;
    try {
      const recipe = apply(past[at], [{ part, key: "color", to: one }]), result = now.isSvg ? await finishSvg(now.design, recipe) : sketch(now.design, recipe, part);
      if (mine === turn && part === chosen && !ended) show(result, true);
    } catch (error) { if (!ended) say(error instanceof Refused ? `${error.message}.` : "미리보기를 만들지 못했습니다.", true); }
  }
  looking = false;
}
let ended = true; // no finger on a colour: a preview that comes late is not shown
const endPreview = () => { wanted = null; ended = true; };
function setColor(color) {
  const part = now.design.parts.find(p => p.name === chosen);
  endPreview();
  return change(recipe => apply(recipe, [{ part: part.name, key: "color", to: color }]), next => `적용했습니다. ${describe(next, [part]).join("") || `${part.label}: 원본 그대로`}`);
}
const showColor = picker({
  preview: color => { ended = false; preview(color); }, pick: setColor,
  cancel: () => { endPreview(); show(made); buttons(); }, wrong: text => say(`${text}.`, true),
  love: color => {
    const had = kept().loved.includes(color), done = keep(all => { all.loved = had ? all.loved.filter(c => c !== color) : [color, ...all.loved].slice(0, LOVED); });
    buttons();
    say(!done ? "이 기기에 저장하지 못했습니다." : had ? "즐겨찾기에서 뺐습니다." : "즐겨찾기에 넣었습니다.", !done);
  },
});

/** What is selected, or what is being marked, drawn over the result. */
function frame() {
  $("after").querySelector(".frame svg")?.remove();
  const box = made?.boxes?.[chosen], line = marking?.line, own = now.design.parts.find(p => p.name === chosen)?.region?.polygon;
  if (now.isSvg || !(box || line || marking?.trace)) return;
  const { width, height } = now.design.picture, path = points => `M${points.map(p => p.join(" ")).join("L")}Z`;
  const pairs = text => { const n = text.split("."), out = []; for (let i = 0; i < n.length; i += 2) out.push([n[i], n[i + 1]]); return out; };
  const inner = marking ? (marking.trace?.length > 1 ? svg("path", { d: path(marking.trace) }) : line ? svg("path", { d: path(pairs(line)) }) : null)
    : own && now.areas[chosen] ? svg("path", { d: path(own) }) : svg("rect", { x: box[0] - 6, y: box[1] - 6, width: box[2] - box[0] + 12, height: box[3] - box[1] + 12, rx: 6 });
  if (inner) $("after").querySelector(".frame").append(svg("svg", { viewBox: `0 0 ${width} ${height}`, "aria-hidden": "true" }, inner));
}

// --- Marking a part by finger (#282) ---------------------------------------------------------------------------------------------

let marking = null; // { how: "touch" | "draw", seeds, loops, line, trace }
function startMarking(how) {
  if (marking?.how === how) return;
  marking = { seeds: [], loops: [], line: "", trace: null, ...marking, how };
  chosen = null;
  view("after");
  $("stage").classList.toggle("draw", how === "draw"); $("stage").classList.toggle("touch", how === "touch");
  $("marker").hidden = false; $("reach-line").hidden = how === "draw" && !marking.seeds.length;
  $("mark-touch").setAttribute("aria-pressed", String(how === "touch")); $("mark-draw").setAttribute("aria-pressed", String(how === "draw"));
  if (!$("area-name").value) $("area-name").value = `영역 ${free()}`;
  $("mark-help").textContent = how === "touch" ? "그림에서 고칠 곳을 누르세요. 이어진 비슷한 색이 함께 골라집니다. 여러 번 누르면 더해집니다." : "고칠 곳의 둘레를 손가락으로 한 바퀴 그리세요. 여러 번 그리면 더해집니다.";
  buttons();
}
const free = () => { let n = 1; while (now.areas[`area${n}`]) n++; return n; };
function stopMarking() {
  marking = null;
  $("stage").classList.remove("draw", "touch");
  $("marker").hidden = true; $("area-name").value = "";
  $("mark-touch").setAttribute("aria-pressed", "false"); $("mark-draw").setAttribute("aria-pressed", "false");
  $("mark-keep").disabled = $("mark-clear").disabled = true;
}
function measure() {
  const { width, height } = now.picture;
  marking.line = outline(marked(now.picture, marking.seeds, marking.loops, $("reach").valueAsNumber), width, height);
  $("reach-line").hidden = !marking.seeds.length && marking.how === "draw";
  $("mark-keep").disabled = !marking.line; $("mark-clear").disabled = !(marking.seeds.length || marking.loops.length);
  if (!marking.line && (marking.seeds.length || marking.loops.length)) $("mark-help").textContent = "너무 작아 지정되지 않았습니다. 범위를 넓히거나 더 크게 그리세요.";
  frame();
}
/** New areas do not touch the numbers of the others. */
function areas(next) {
  const design = open(now.picture, now.entry, next);
  now.areas = next; now.design = design;
}
function keepArea() {
  const label = $("area-name").value.trim(), taken = now.design.parts.some(p => p.names.some(n => n.replace(/\s/g, "") === label.replace(/\s/g, "")));
  if (!marking?.line) return undefined;
  if (!nameable(label)) return say("이름은 한글, 영문, 숫자로 12자까지입니다.", true);
  if (taken) return say(`'${label}'은 이미 있는 이름입니다. 다른 이름을 적으세요.`, true);
  const name = `area${free()}`;
  try { areas({ ...now.areas, [name]: { label, line: marking.line } }); } catch (error) { return say(`${error.message}.`, true); }
  stopMarking();
  busy = busy.then(async () => { await draw(); choose(name); say(`'${label}' 영역을 지정했습니다. 어떻게 바꿀까요? 예: ${label} 붉게`); });
  return busy;
}
function dropArea(name) {
  busy = busy.then(async () => {
    const { [name]: gone, ...rest } = now.areas;
    areas(rest);
    past = past.map(r => { const { [name]: _, ...other } = r; return other; });
    chosen = null; last = null;
    await draw();
    say(`'${gone.label}' 영역을 지웠습니다.`);
  });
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
  $("picker").hidden = !part;
  if (part) {
    $("pick-title").textContent = `${part.label}의 색`;
    $("pick-note").textContent = part.free ? "" : "명암은 남습니다. 기본 팔레트의 빨강부터 분홍까지는 색조만 바꾸고, 그 밖의 색은 진하기와 밝기까지 맞춥니다.";
    showColor(valueOf(recipe, part.name, "color"), kept());
  }
  const mine = kept().versions.filter(v => v.sha256 === now.sha256);
  $("no-versions").hidden = mine.length > 0;
  $("versions").replaceChildren(...mine.slice().reverse().map(v => {
    const back = el("button", { type: "button" }, "불러오기"), gone = el("button", { type: "button" }, "삭제");
    back.addEventListener("click", () => {
      try { if (!now.isSvg) areas({ ...now.areas, ...v.areas }); } catch { return say("이 버전을 불러오지 못했습니다.", true); }
      return change(v.recipe, `${v.name}을 불러왔습니다.`);
    });
    gone.addEventListener("click", () => { keep(all => { all.versions = all.versions.filter(o => o.at !== v.at); }); buttons(); say(`${v.name}을 지웠습니다.`); });
    return el("li", {}, el("span", {}, el("b", {}, v.name), el("br"), el("span", { className: "small" }, v.lines.join(" / "))), back, gone);
  }));
}

function controls(part, recipe) {
  const keys = now.isSvg ? SVG_KEYS : Object.keys(LIMITS).filter(k => (part.free || ["light", "sat"].includes(k)) && (k !== "space" || part.pieces?.length > 1));
  const text = next => `적용했습니다. ${describe(next, [part]).join("") || `${part.label}: 원본 그대로`}`;
  const set = (key, value) => change(last => apply(last, [{ part: part.name, key, to: value }]), text);
  const nudge = (key, by) => change(last => apply(last, [{ part: part.name, key, to: Math.min(LIMITS[key][1], Math.max(LIMITS[key][0], valueOf(last, part.name, key) + by)) }]), text);
  const gone = now.areas[part.name] ? el("button", { type: "button" }, "이 영역 지우기") : null;
  gone?.addEventListener("click", () => dropArea(part.name));
  return [...keys.map(key => {
    const value = valueOf(recipe, part.name, key), [low, high] = LIMITS[key];
    const field = el("input", { type: "number", id: `set-${key}`, value, min: low, max: high, step: key === "thick" ? .5 : 1 }), less = el("button", { type: "button" }, "−"), more = el("button", { type: "button" }, "+");
    less.setAttribute("aria-label", `${WORDS[key]} 줄이기`);
    more.setAttribute("aria-label", `${WORDS[key]} 늘리기`);
    less.addEventListener("click", () => nudge(key, -STEP[key]));
    more.addEventListener("click", () => nudge(key, STEP[key]));
    field.addEventListener("change", () => { if (field.value === "" || !Number.isFinite(field.valueAsNumber)) field.value = value; else set(key, field.valueAsNumber); });
    return el("div", { className: "row" }, el("label", { htmlFor: field.id }, `${WORDS[key]} (${UNIT[key]})`), less, field, more);
  }), ...(gone ? [gone] : [])];
}
function choose(name) { endPreview(); chosen = name; show(made); buttons(); }

// --- Changing ------------------------------------------------------------------------------------------------------------

let busy = Promise.resolve();
/** One change after the other, each from what the one before left. What cannot be drawn is not kept. */
function change(wish, text, revise = false) {
  busy = busy.then(async () => {
    const mine = turn, from = revise && at ? at - 1 : at; // a corrected sentence counts from before the one it corrects
    let next;
    try { next = clean(typeof wish === "function" ? wish(past[from]) : wish, now.design.parts); } catch (error) { say(`${error.message}.`, true); buttons(); return false; }
    if (JSON.stringify(next) === JSON.stringify(made.recipe)) { show(made); say("바뀐 것이 없습니다. 이미 그 상태입니다."); buttons(); return false; }
    say("적용하는 중입니다.");
    await new Promise(done => setTimeout(done, 30)); // lets the words appear before the work begins
    if (mine !== turn) return false;
    const before = [past, at];
    past = [...past.slice(0, from + 1), next].slice(-MOST);
    last = null; // set again by a sentence
    at = past.length - 1;
    if (await draw()) { remember(before[0][from], next); buttons(); say(typeof text === "function" ? text(next) : text); if ($("stage").dataset.view === "before") view("after"); return true; }
    [past, at] = before; show(made); buttons();
    return false;
  });
  return busy;
}
/** The colours that were just given, newest first. */
function remember(old, next) {
  const fresh = Object.keys(next).filter(n => next[n].color && next[n].color !== old[n]?.color).map(n => next[n].color);
  if (fresh.length) keep(all => { all.recent = [...new Set([...fresh, ...all.recent])].slice(0, RECENT); });
}
function step(by) {
  busy = busy.then(async () => {
    endPreview();
    const to = Math.max(0, Math.min(past.length - 1, at + by)), count = Math.abs(to - at);
    if (!count) return say(by < 0 ? "되돌릴 것이 없습니다." : "다시 할 것이 없습니다.");
    at = to; last = null;
    await draw();
    return say(by < 0 ? `${count === 1 ? "한" : count} 단계 되돌렸습니다.` : "다시 적용했습니다.");
  });
  return busy;
}
function save() {
  if ($("save").disabled) return say("저장할 변경이 없습니다.");
  const time = new Date(), name = `버전 ${time.toLocaleString("ko-KR", { month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" })}`;
  const done = keep(all => { all.versions = [...all.versions, { sha256: now.sha256, at: time.getTime(), name, recipe: made.recipe, areas: now.areas, lines: describe(made.recipe, now.design.parts) }].slice(-50); });
  buttons();
  say(done ? `${name}을 이 기기에 저장했습니다.` : "이 기기에 저장하지 못했습니다. 이미지로 저장하세요.", !done);
}

/** One line of the conversation. The last one that changed something can be taken back and said differently. */
function note(sentence, answer, fix = null) {
  $("talk").querySelector("button")?.remove();
  const line = el("li", {}, el("span", {}, sentence), el("span", { className: "answer" }, answer));
  if (fix) { const again = el("button", { type: "button" }, "고쳐서 다시"); again.addEventListener("click", fix); line.append(again); }
  $("talk").append(line);
  while ($("talk").children.length > 20) $("talk").firstChild.remove();
  $("talk").scrollTop = $("talk").scrollHeight;
}

/** `others`: what else the speech service may have heard. They are only offered, never chosen. */
async function command(sentence, others = []) {
  if (!now) return undefined;
  await busy;
  $("maybe").replaceChildren();
  const context = { recipe: past[at], last }, wish = understand(sentence, now.design.parts, chosen, context);
  const answered = () => note(sentence, $("said").textContent);
  if (wish.ask) {
    say(wish.ask, true);
    const able = others.filter(o => o !== sentence && !understand(o, now.design.parts, chosen, context).ask).slice(0, 2);
    $("maybe").replaceChildren(...able.map(o => { const one = el("button", { type: "button" }, `혹시 "${o}"`); one.addEventListener("click", () => { $("words").value = o; command(o); }); return one; }));
    return answered();
  }
  if (wish.select) { choose(wish.select); say(`${now.design.parts.find(p => p.name === chosen).label}을(를) 골랐습니다. 어떻게 바꿀까요?`); return answered(); }
  if (wish.commands) {
    if (wish.commands[0] !== "approve") last = null;
    await { undo: () => step(-(wish.times ?? 1)), redo: () => step(1), reset: () => change({}, "원본으로 되돌렸습니다. 되돌리기로 취소할 수 있습니다."), save,
      compare: () => { view("both"); say("원본과 나란히 놓았습니다."); }, approve: ask }[wish.commands[0]]();
    return wish.commands[0] === "approve" ? undefined : answered();
  }
  const chosenBefore = chosen, names = new Set(wish.changes.map(c => c.part));
  chosen = wish.changes.at(-1).part;
  const back = wish.changes.filter(c => c.restore).map(c => `${now.design.parts.find(p => p.name === c.part).label} ${WORDS[c.key] ?? "전체"}`);
  const text = next => [wish.revise ? "앞의 변경을 고쳤습니다." : "적용했습니다.", back.length ? `원래대로: ${back.join(", ")}.` : "", describe(next, now.design.parts.filter(p => names.has(p.name))).join(" / ") || (back.length ? "" : "지금은 원본 그대로입니다.")].filter(Boolean).join(" ");
  const done = await change(recipe => apply(recipe, wish.changes), text, wish.revise);
  if (!done) { chosen = chosenBefore; show(made); buttons(); return answered(); }
  last = { text: wish.text ?? sentence, changes: wish.changes, chosen: chosenBefore };
  const mine = [turn, at];
  return note(sentence, $("said").textContent, async () => {
    $("words").value = sentence; $("words").focus();
    if (mine[0] === turn && mine[1] === at) { await step(-1); say("되돌렸습니다. 글을 고치고 적용을 누르세요."); }
    $("talk").querySelector("button")?.remove();
  });
}

// --- Voice: asked for once, and only while the button is on ------------------------------------------------------------------
// The service of the phone ends by itself after a short silence. Here only the user's second tap ends it: it is started again and the
// pieces are put together, so that a pause in a long sentence loses nothing.

const Hearing = window.SpeechRecognition ?? window.webkitSpeechRecognition;
const TROUBLE = { "not-allowed": "마이크를 쓸 수 없습니다. 브라우저의 사이트 설정에서 마이크를 허용하거나 자판의 마이크를 쓰세요.", "service-not-allowed": "이 브라우저가 음성 인식을 허용하지 않습니다. 자판의 마이크를 쓰세요.",
  "audio-capture": "마이크를 찾지 못했습니다. 다른 앱이 쓰고 있으면 닫고 다시 누르세요.", network: "음성 인식 서비스에 연결하지 못했습니다. 자판의 마이크를 쓰세요.", "language-not-supported": "이 기기의 음성 인식에 한국어가 없습니다. 자판의 마이크를 쓰세요." };
const LONGEST = 90e3, PAUSES = 3;
let ear = null; // { tool, text, piece, sure, others, stop, quiet, began, bad }

/** The pieces of one session. Chrome on Android repeats what it already said, a little longer each time. */
export function gathered(results) {
  const out = [], bare = t => t.replace(/\s+/g, "");
  for (const r of results) {
    const text = r[0].transcript.trim();
    if (!text) continue;
    if (out.length && bare(text).startsWith(bare(out.at(-1)))) out[out.length - 1] = text; else if (!out.length || bare(out.at(-1)) !== bare(text)) out.push(text);
  }
  return out.join(" ");
}
function listen() {
  if (ear) return endHearing();
  if (!Hearing) { $("words").focus(); return say("이 브라우저는 말하기 버튼을 지원하지 않습니다. 자판의 마이크로 말하면 같은 결과가 나옵니다.", true); }
  if (!kept().voice) { $("consent").hidden = false; return undefined; }
  $("maybe").replaceChildren();
  ear = { tool: null, text: "", piece: "", sure: true, others: [], stop: false, quiet: 0, began: Date.now(), bad: "" };
  $("words").value = "";
  if (!hear()) return undefined;
  const mine = ear;
  setTimeout(() => { if (ear === mine) { mine.unseen = true; endHearing(); } }, LONGEST); // forgotten: what was heard is only shown
  $("mic").textContent = "다 말했어요"; $("mic").className = "on";
  return say("듣고 있습니다. 잠깐 쉬어도 됩니다. 끝나면 ‘다 말했어요’를 누르세요.");
}
function hear() {
  const mine = ear, tool = mine.tool = new Hearing();
  Object.assign(tool, { lang: "ko-KR", interimResults: true, maxAlternatives: 3, continuous: true });
  tool.onresult = event => {
    if (ear !== mine || mine.tool !== tool) return;
    const results = [...event.results];
    mine.quiet = 0;
    mine.piece = gathered(results);
    mine.sure = results.every(r => r.isFinal);
    const end = results.at(-1); // other hearings of the last piece
    mine.others = [...end].slice(1).map(a => [mine.text, mine.piece.slice(0, mine.piece.length - end[0].transcript.trim().length).trim(), a.transcript.trim()].filter(Boolean).join(" "));
    $("words").value = [mine.text, mine.piece].filter(Boolean).join(" ");
  };
  tool.onerror = event => { if (ear === mine && !["no-speech", "aborted"].includes(event.error)) mine.bad = TROUBLE[event.error] ?? "말을 알아듣지 못했습니다. 다시 하거나 글로 적으세요."; };
  tool.onend = () => {
    if (ear !== mine || mine.tool !== tool) return;
    if (mine.piece) { mine.text = [mine.text, mine.piece].filter(Boolean).join(" "); mine.piece = ""; } else mine.quiet++;
    if (mine.stop || mine.bad || mine.quiet >= PAUSES || Date.now() - mine.began > LONGEST) return heard();
    setTimeout(() => { if (ear === mine && !mine.stop) hear(); else if (ear === mine) heard(); }, 250);
  };
  try { tool.start(); return true; } catch { mine.bad = "말하기를 시작하지 못했습니다. 글로 적으세요."; heard(); return false; }
}
function endHearing() {
  const mine = ear;
  mine.stop = true;
  try { mine.tool.stop(); } catch { /* it had ended */ }
  setTimeout(() => { if (ear === mine) { if (mine.piece) mine.text = [mine.text, mine.piece].filter(Boolean).join(" "); heard(); } }, 1500); // some never say that they ended
}
function heard() {
  const { text, sure, stop, bad, others, unseen } = ear;
  ear.tool.onend = null;
  try { ear.tool.abort?.(); } catch { /* it had ended */ }
  ear = null;
  $("mic").textContent = "말하기"; $("mic").className = "";
  if (bad) return say(text ? `${bad} 지금까지 들은 글은 남겨 두었습니다.` : bad, true);
  if (!text) return say("들린 말이 없습니다. 다시 눌러 말씀하세요.", true);
  $("words").value = text;
  if (!stop || !sure || unseen) return say("이렇게 들었습니다. 글을 확인하고 적용을 누르세요.");
  return command(text, others);
}

// --- Files and approval --------------------------------------------------------------------------------------------------------

/** The finished file, checked again from its bytes. */
async function result() {
  const mine = turn, recipe = made.recipe, done = now.isSvg ? made : await finish(now.design, recipe);
  if (mine !== turn || recipe !== made.recipe) throw new Refused("그 사이에 바뀌었습니다. 다시 누르세요");
  return done;
}
const file = (bytes, name, type = now.isSvg ? "svg" : "png") => new File([bytes], `${name}.${type}`, { type: { svg: "image/svg+xml", jpg: "image/jpeg" }[type] ?? `image/${type}` });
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
  await navigator.share({ files: [done ? file(done.bytes, `시안-승인전-${now.name}-${done.sha256.slice(0, 8)}`) : file(now.bytes, now.name, now.type || "png")] });
});

export function request(id, sha, recipe, lines, done, day, marks = {}) {
  const used = Object.fromEntries(Object.entries(marks).filter(([name]) => recipe[name]));
  const order = { v: 1, parent: id, parent_sha256: sha, recipe, sha256: done.sha256, ...(Object.keys(used).length ? { areas: used } : {}) };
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
  const href = request(now.id, now.sha256, done.recipe, lines, done, day, now.areas);
  if (href.length > 8000) throw new Refused("직접 지정한 영역이 많아 한 번에 승인 요청을 만들 수 없습니다. 영역을 줄이세요");
  $("confirm-yes").href = href;
  say("");
  $("confirm").showModal();
  return undefined;
});

for (const [button, field] of [["photo", "photo-file"], ["browse", "file"]]) {
  $(button).addEventListener("click", () => $(field).click());
  // The field is emptied so that the same picture can be chosen again. It is hidden: next to it stood "선택된 파일 없음" after every success.
  $(field).addEventListener("change", event => { const one = event.target.files[0]; if (one) local(one); else state("사진을 받지 못했습니다. ‘파일에서 고르기’로 다시 골라 보세요.", true); event.target.value = ""; });
}
for (const one of ["after", "before", "both"]) $(`view-${one}`).addEventListener("click", () => view(one));
$("ask").addEventListener("submit", event => { event.preventDefault(); if (ear) endHearing(); else command($("words").value); });
document.addEventListener("visibilitychange", () => { if (document.hidden && ear) { ear.unseen = true; endHearing(); } }); // never listens in the background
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
  if (marking) return;
  const box = event.target.getBoundingClientRect(), x = (event.clientX - box.left) / box.width * now.design.picture.width, y = (event.clientY - box.top) / box.height * now.design.picture.height;
  const area = b => (b[2] - b[0]) * (b[3] - b[1]);
  const hit = now.design.parts.filter(p => { const b = made.boxes[p.name]; return x >= b[0] - 8 && x <= b[2] + 8 && y >= b[1] - 8 && y <= b[3] + 8; }).sort((a, b) => area(made.boxes[a.name]) - area(made.boxes[b.name]))[0];
  choose(hit?.name ?? null); // the smallest one under the finger
});
$("share").hidden = !navigator.canShare?.({ files: [new File([new Uint8Array(1)], "x.png", { type: "image/png" })] });
$("zoom").addEventListener("click", () => { const on = $("stage").classList.toggle("zoom"); $("zoom").setAttribute("aria-pressed", String(on)); $("zoom").textContent = on ? "원래 크기로" : "크게 보기"; });
$("mark-touch").addEventListener("click", () => startMarking("touch"));
$("mark-draw").addEventListener("click", () => startMarking("draw"));
$("mark-stop").addEventListener("click", () => { stopMarking(); frame(); });
$("mark-clear").addEventListener("click", () => { marking.seeds = []; marking.loops = []; measure(); });
$("mark-keep").addEventListener("click", keepArea);
$("reach").addEventListener("change", () => { if (marking?.seeds.length) measure(); });
const spot = event => {
  const box = $("after").querySelector("canvas").getBoundingClientRect(), { width, height } = now.picture;
  return [Math.min(width, Math.max(0, Math.round((event.clientX - box.left) / box.width * width))), Math.min(height, Math.max(0, Math.round((event.clientY - box.top) / box.height * height)))];
};
$("after").addEventListener("click", event => { if (marking?.how === "touch" && event.target.tagName === "CANVAS") { marking.seeds.push(spot(event)); measure(); } });
$("after").addEventListener("pointerdown", event => {
  if (marking?.how !== "draw" || event.target.tagName !== "CANVAS" || !event.isPrimary) return;
  event.target.setPointerCapture(event.pointerId);
  marking.trace = [spot(event)];
});
$("after").addEventListener("pointermove", event => { if (marking?.trace && event.isPrimary) { marking.trace.push(spot(event)); frame(); } });
for (const end of ["pointerup", "pointercancel"]) $("after").addEventListener(end, () => {
  if (!marking?.trace) return;
  if (end === "pointerup" && marking.trace.length > 2) marking.loops.push(marking.trace);
  marking.trace = null;
  measure();
});
start();
