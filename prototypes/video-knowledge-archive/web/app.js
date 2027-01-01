import { ask, trial } from "./api.js";

const $ = id => document.getElementById(id);
const STATE = { approved: "승인됨", pending: "검수 대기", rejected: "검수에서 반려", waiting: "분석 안 함", held: "원본 링크 없음" };
// What an approval is worth. Nothing here can prove that someone watched the video.
const approval = a => a.synthetic ? "합성 자료 승인 (실제 검증 아님)" : a.review.owner ? "사용자 승인" : "승인됨 (작성자·원본 확인 안 됨)";
const CHECK = { unverified: "독립 검증 안 됨", supported: "근거 확인됨", disputed: "반대 근거 있음" };
const CERTAINTY = { stated: "이름이 나옴", likely: "불확실", unknown: "누구인지 모름" };
const WHY = {
  schema: "파일의 형식이 맞지 않아 저장하지 않았습니다.", not_json: "JSON 형식이 아닙니다.", unknown_schema: "이 프로그램이 아는 형식이 아닙니다.",
  too_large: "파일이 너무 큽니다.", answer: "기록이 많아 한 번에 받을 수 있는 크기를 넘었습니다. 일부만 담긴 파일은 만들지 않았고, 보관된 기록은 그대로입니다.",
  page: "목록을 이어서 읽지 못했습니다. 보관함을 다시 열어 주세요.", url: "영상 주소를 확인해 주세요.", duration: "영상 길이를 확인해 주세요.", busy: "이미 분석하고 있습니다.",
  stale: "검수한 뒤에 분석이 바뀌었습니다. 새 분석으로 다시 검수해 주세요.", no_url: "원본 영상 주소가 없어 등록할 수 없습니다.",
  no_original: "화면과 음성을 모두 분석하지 않은 구간이 있어 승인할 수 없습니다. 다시 분석해 주세요.",
  reviewer: "파일로 넣는 검수에는 '사용자'라는 이름을 쓸 수 없습니다.", not_review: "검수 결과 파일이 아닙니다.",
  no_source: "근거 주소가 없는 주장 확인 결과가 있어 저장하지 않았습니다.", not_found: "기록을 찾을 수 없습니다.", has_url: "이미 원본 주소가 있습니다.",
  not_analysing: "지금은 분석 기능을 쓰지 않습니다.", no_analysis: "아직 분석이 없습니다.", not_connected: "시험판은 예시 영상만 분석합니다. 이 영상은 목록에 두었고, 분석 결과 파일을 넣을 수 있습니다.",
  no_key: "Gemini API 키가 없어 분석을 요청하지 않았습니다.", no_sdk: "Gemini 프로그램(google-genai)이 설치되지 않았습니다.",
  unsupported: "지금은 YouTube 영상만 자동으로 분석할 수 있습니다.", rate_limit: "Gemini 사용 한도에 걸려 멈췄습니다. 나중에 이어서 분석해 주세요.",
  daily_limit: "정해 둔 하루 요청 횟수를 모두 썼습니다. 내일 이어서 분석해 주세요.", key_refused: "Gemini가 API 키를 거절했습니다.",
  forbidden: "Gemini가 요청을 거절했습니다(403). 키의 권한이나 영상의 공개 여부를 확인해 주세요.", not_available: "영상이나 분석 모델을 찾을 수 없습니다.",
  bad_request: "Gemini가 요청을 처리하지 못했습니다. 비공개 영상이거나 너무 길 수 있습니다.", unreachable: "여러 번 시도했지만 응답이 없습니다.",
  incomplete: "분석이 중간에 끊겨 저장하지 않았습니다.", bad_answer: "분석 결과의 형식이 맞지 않아 저장하지 않았습니다.",
  later: "다른 저장이 진행 중이라 하지 못했습니다. 잠시 뒤 다시 눌러 주세요.", sheet: "보관함 시트가 직접 고쳐져 읽을 수 없습니다. 시트의 버전 기록에서 이전 상태로 되돌려 주세요.",
  offline: "프로그램에 연결하지 못했습니다. 실행 중인지, 인터넷이 되는지 확인해 주세요.",
  not_public_test: "공개 시험 연결은 정해진 시험 영상만 분석합니다. 이 영상의 주소는 보내지 않았습니다.", free_tier: "Gemini 무료 연결에는 공개 시험 영상만 보냅니다. 이 영상의 주소는 보내지 않고 보관만 했습니다.", relay: "공개 시험 연결이 응답하지 않습니다.",
  provider: "분석 중 오류가 났습니다.", internal: "프로그램 오류로 분석하지 못했습니다.", interrupted: "프로그램이 꺼져 분석이 중단됐습니다. 다시 분석해 주세요.",
};
const asked = { q: "", category: "", tag: "", state: "" };
const INTEREST = ["정하지 않음", "조금", "보통", "높음"];
const LAST = ["기타", "미분류"];
const REFUSED = ["free_tier", "not_public_test"]; // Another try changes nothing for these.
const PAGE = 50;
let trail = [""]; // Where each opened page of the list starts; the last one is on screen.
let turning = false;
let timer = null, turn = 0, search = 0, shared = "", installer = null, provider = "";
// This stage of the app keeps and plays videos. Analysing and reviewing stay in the program for the modes that use them (#148).
const analysing = () => !["keep", "demo"].includes(provider);

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.flat(3).filter(c => c !== null && c !== undefined && c !== false));
  return node;
}
const button = (text, onclick, className = "") => el("button", { type: "button", className, onclick }, text);
const link = (href, text, className = "") => el("a", { href, className, target: "_blank", rel: "noopener noreferrer" }, text);
// The shared look knows four kinds of state (docs/app-design.md).
const LOOK = { approved: "ok", rejected: "bad", pending: "ask", waiting: "ask", held: "ask" };
const badge = (text, state = "") => el("span", { className: `badge ${LOOK[state] || state}` }, text);
const field = (name, input) => el("label", {}, name, input);
const when = value => {
  const at = new Date(value);
  return Number.isNaN(at.getTime()) ? "시각 모름" : at.toLocaleString("ko-KR", { dateStyle: "medium", timeStyle: "short" });
};
const clock = s => [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].filter((n, i) => i || n)
  .map(n => String(n).padStart(2, "0")).join(":");

function notice(text) {
  $("notice").textContent = text;
  $("notice").hidden = !text;
  clearTimeout(notice.timer);
  if (text) notice.timer = setTimeout(() => notice(""), 7000);
}

async function api(...request) {
  try { return await ask(...request); } catch (error) {
    const known = error.code === "too_large" && error.where === "answer";
    throw Object.assign(new Error(known ? WHY.answer : (WHY[error.code] || "처리하지 못했습니다.") + (error.where ? ` (${error.where})` : "")), { code: error.code });
  }
}

// Every action reports its own failure and never runs twice from a double tap.
const act = work => async event => {
  event.preventDefault?.();
  const by = event.submitter || event.currentTarget;
  if (by.disabled) return;
  by.disabled = true;
  try { await work(event); } catch (error) { notice(error.message); } finally { by.disabled = false; }
};

function save(name, text) {
  const href = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  el("a", { href, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(href), 1000);
}

async function take(text, only) {
  let body;
  try { body = JSON.parse(text.replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, "")); } catch { throw new Error(WHY.not_json); }
  // A backup may carry approvals, so it is not accepted where a review is expected.
  if (only && body?.schema !== only) throw new Error(WHY.not_review);
  const got = await api("import", "POST", body);
  notice({ "video-review/1": "검수 결과를 저장했습니다.",
    "video-analysis/1": got.created ? "분석 결과를 넣었습니다. 검수를 기다립니다." : "이미 있는 분석이라 추가하지 않았습니다.",
    "video-archive/1": `영상 ${got.total}개 중 새로운 ${got.created}개를 넣었습니다.${got.unapproved ? ` 조건에 맞지 않는 승인 ${got.unapproved}개는 검수 대기로 바꿨습니다.` : ""}` }[got.kind]);
  if (got.id && location.hash !== `#${got.id}`) location.hash = got.id; else await draw();
}

function importer(title, help, only) {
  const text = el("textarea", { placeholder: "{ ... }", spellcheck: false });
  return el("details", { className: "importer" }, el("summary", {}, title), el("div", {}, el("p", { className: "soft" }, help),
    field("파일 고르기", el("input", { type: "file", accept: ".json,application/json", onchange: act(async e => {
      const [file] = e.target.files;
      if (file) await take(await file.text(), only);
    }) })),
    field("또는 붙여넣기", text), button("넣기", act(() => take(text.value, only)), "main")));
}

function labels(v) {
  return el("div", { className: "row" },
    v.job === "running" ? badge("분석 중", "pending") : null, v.analysis || analysing() ? badge(v.state === "approved" ? approval(v.analysis) : STATE[v.state], v.state) : null,
    v.newer ? badge(`새 분석: ${STATE[v.newer]}`, v.newer) : null, v.job === "failed" && analysing() ? badge("분석 오류", "bad") : null,
    v.analysis?.synthetic || v.id.startsWith("yt-SYNTH-") ? badge("합성 예시") : null, v.analysis?.provider === "local" ? badge("직접 넣은 로컬 분석") : null, badge(v.category),
    v.interest ? badge(`관심 ${INTEREST[v.interest]}`) : null);
}

// Made-up videos have no original anywhere, so nothing is asked of YouTube for them.
const watchable = v => /^yt-(?!SYNTH-)/.test(v.id);

// The one public video of the public demo. Asking YouTube for any other picture would tell it what someone keeps (#310).
const SHOWN = "yt-WP6g1zump_o";

/** The section's name. Only the demo's own video gets YouTube's thumbnail. Never a made-up picture. */
function picture(v) {
  const cover = el("span", { className: "cover", ariaHidden: "true" }, v.category);
  const box = el("div", { className: "picture" }, cover);
  if (provider !== "demo" || v.id !== SHOWN) return box;
  const image = el("img", { alt: "", loading: "lazy", decoding: "async" });
  // For a video that is gone, YouTube sends a small grey picture instead of an error.
  image.onload = () => image.naturalWidth > 120 ? cover.remove() : image.remove();
  image.onerror = () => image.remove();
  image.src = `https://i.ytimg.com/vi/${v.id.slice(3)}/hqdefault.jpg`;
  box.append(image);
  return box;
}

const card = v => el("a", { className: "item video", href: `#${v.id}` }, picture(v),
  el("div", { className: "about" }, el("strong", { className: "two" }, v.title),
    v.analysis && analysing() ? el("p", { className: "soft one" }, v.analysis.summary[0].text) : v.channel ? el("p", { className: "soft one" }, v.channel) : null,
    el("div", { className: "row" }, badge(v.category), v.analysis && analysing() ? badge(v.state === "approved" ? approval(v.analysis) : STATE[v.state], v.state) : null,
      v.job === "running" ? badge("분석 중", "pending") : null, v.job === "failed" && analysing() ? badge("분석 오류", "bad") : null)));

function pick(name, key, options) {
  const box = el("select", { onchange: e => { asked[key] = e.target.value; trail = [""]; list(); } },
    el("option", { value: "" }, "전체"), options.map(([value, text]) => el("option", { value }, text)));
  box.value = asked[key];
  if (box.selectedIndex < 0) {
    box.value = asked[key] = "";
    trail = [""];
  }
  return field(name, box);
}

const MODE = {
  gemini: "Gemini 연결: 정해진 공개 시험 영상만 Google로 보내 분석합니다. 다른 주소는 보내지 않고 보관만 합니다.",
  "gemini-relay": "공개 시험: 정해진 시험 영상만 분석하며 주소와 결과가 공개 기록에 남습니다. 다른 주소는 보내지 않고 보관만 합니다.",
  demo: "바꾼 내용은 저장되지 않고 새로 고치면 사라집니다. 시연 영상 1개의 대표 이미지와, 재생을 누른 영상만 YouTube에서 불러옵니다.",
  keep: "보관만 하고 분석하지 않습니다. 재생, YouTube에서 열기, 제목 가져오기를 누를 때만 그 영상의 번호가 YouTube로 갑니다.",
  private: "본인만 보는 비공개 보관함입니다. 기록은 내 Google 시트에만 저장하고 분석하지 않습니다. 'YouTube에서 열기'를 누를 때만 YouTube로 갑니다.",
  mock: "시험판: 합성 예시만 분석하며 외부로 보내지 않습니다.",
};
const showMode = name => { provider = name; $("mode").textContent = MODE[name] || ""; };

const TABS = [["", "홈"], ["library", "보관함"], ["add", "등록"]];

function tabs(id) {
  const here = id === "" || id === "add" ? id : "library";
  $("tabs").replaceChildren(...TABS.map(([key, name]) => {
    const tab = el("a", { href: `#${key}` }, name);
    if (key === here) tab.setAttribute("aria-current", id.includes("-") ? "true" : "page");
    return tab;
  }));
}

/** One row: swiped sideways on a phone, one line of a grid on a wide screen. */
const shelf = (title, videos, change) => videos.length ? el("section", { className: "pane" },
  el("div", { className: "shelf-head" }, el("h2", {}, title), change ? button("전체 보기", () => open(change), "more") : null),
  el("div", { className: "shelf" }, videos.slice(0, 12).map(card))) : null;

const open = change => { Object.assign(asked, { q: "", category: "", tag: "", state: "" }, change); trail = [""]; location.hash = "library"; };

async function homePage() {
  // The private server sends the first few of each row with the counts; the other stores send everything.
  const got = await api("videos?view=home&fresh=1");
  showMode(got.provider);
  const words = el("input", { type: "search", placeholder: "제목, 내용, 사람, 메모" });
  const check = got.videos.filter(v => v.job === "failed" || ["pending", "held"].includes(v.state) || v.newer === "pending");
  const liked = got.videos.filter(v => v.interest).sort((a, b) => b.interest - a.interest);
  // Only sections that have a video, the fullest first; those without a name for it come last.
  const sections = (got.shelves ?? got.categories).map(name => [name, got.videos.filter(v => v.category === name)]);
  if (!got.shelves) sections.sort(([a, x], [b, y]) => LAST.includes(a) - LAST.includes(b) || y.length - x.length);
  return [
    el("h2", { className: "title" }, "모아 둔 영상을 찾아보세요."),
    el("form", { className: "find", role: "search", onsubmit: e => { e.preventDefault(); open({ q: words.value }); } },
      field("보관함에서 찾기", words), el("button", { className: "main" }, "찾기")),
    got.total ? null : el("div", { className: "panel" }, el("p", {}, "아직 영상이 없습니다."), el("a", { href: "#add", className: "jump" }, "첫 영상 등록하기")),
    shelf("최근 추가", got.videos, {}),
    shelf("중요 자료", liked),
    sections.map(([name, videos]) => shelf(name, videos, { category: name })),
    got.more ? el("p", { className: "soft" }, `그 밖의 분류 ${got.more}개는 보관함의 '분류'에서 고를 수 있습니다.`) : null,
    got.interests.length ? el("section", { className: "pane" }, el("h2", {}, "내 관심 주제"),
      el("p", { className: "soft" }, "영상에 직접 표시한 관심도로 계산합니다. 표시를 바꾸거나 지우면 바로 달라집니다."),
      el("div", { className: "row" }, got.interests.map(i => button(`#${i.tag}`, () => open({ tag: i.tag }))))) : null,
    analysing() ? shelf(`확인이 필요한 영상 ${got.check ?? check.length}개`, check) : null,
  ].flat();
}

/** "3:25" and "1:03:25" as seconds; a number alone is minutes. */
const lasting = text => {
  const parts = text.trim().split(":").map(Number);
  return text.trim() ? parts.length === 1 ? parts[0] * 60 : parts.reduce((sum, n) => sum * 60 + n, 0) : null;
};

async function addPage() {
  const first = await api("videos?limit=1&fresh=1");
  const url = el("input", { type: "url", required: true, placeholder: "https://www.youtube.com/watch?v=...", autocomplete: "off", value: shared });
  shared = "";
  const length = el("input", { placeholder: "선택. 예: 3:25", pattern: "\\s*([0-9]{1,2}:)?[0-9]{1,4}(:[0-5][0-9])?\\s*", title: "분:초 또는 시:분:초" });
  const name = el("input", { maxLength: 200, placeholder: trial ? "선택. 시연판은 제목을 가져오지 못합니다" : "선택. 나중에 적어도 됩니다" });
  const add = async (address, time = "") => {
    const got = await api("videos", "POST", { url: address, title: name.value, duration: lasting(time) });
    notice(!got.created ? "이미 있는 영상입니다. 기존 기록을 엽니다." : analysing() ? "영상을 등록했습니다." : "영상을 보관했습니다.");
    location.hash = got.id;
  };
  showMode(first.provider);
  return [
    el("h2", { className: "title" }, "영상 등록"),
    el("form", { className: "panel", onsubmit: act(() => add(url.value, length.value)) },
      el("div", { className: "add" }, field("영상 주소", url), analysing() ? field("길이(분:초)", length) : field("제목", name), el("button", { className: "main" }, analysing() ? "등록하기" : "보관하기")),
      first.examples.length ? el("div", { className: "row" }, el("span", { className: "soft" }, "예시로 해 보기:"),
        first.examples.map((x, i) => button(`예시 ${i + 1}`, act(() => add(x))))) : null),
    trial ? null : importer("분석 결과·검수 결과·백업 파일 넣기", "Gemini 분석 결과, 로컬에서 정리한 분석, GPT 검수 결과, 이 프로그램에서 내보낸 파일을 구분해서 넣습니다. 넣은 분석은 검수 전까지 원본과 대조되지 않은 상태입니다."),
    trial ? null : el("div", { className: "row" }, button("전체 내보내기 (JSON)", act(async () =>
      save(`video-archive-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(await api("export"), null, 1))))),
  ];
}

/** One page of the list. A place that the server does not know any more starts again from the top. */
async function read(fresh) {
  const from = cursor => api(`videos?${new URLSearchParams({ ...asked, limit: PAGE, cursor, ...fresh ? { fresh: 1 } : {} })}`);
  const mine = trail;
  let got;
  try { got = await from(mine.at(-1)); } catch (error) {
    if (error.code !== "page" || mine.length < 2) throw error;
    mine.splice(1);
    got = await from("");
  }
  while (!got.videos.length && mine.length > 1) { // The last page was deleted.
    mine.pop();
    got = await from(mine.at(-1));
  }
  return got;
}

async function libraryPage() {
  const before = JSON.stringify(asked), got = await read(true);
  showMode(got.provider);
  const words = el("input", { type: "search", value: asked.q, placeholder: "제목, 내용, 사람, 메모", oninput: e => {
    asked.q = e.target.value;
    trail = [""];
    clearTimeout(words.timer);
    words.timer = setTimeout(list, 200);
  } });
  const nodes = [
    el("h2", { className: "title" }, "보관함"),
    el("section", { className: analysing() ? "fields" : "fields few" }, field("찾기", words), pick("분류", "category", got.categories.map(c => [c, c])),
      pick("태그", "tag", got.tags.map(t => [t, t])), analysing() ? pick("상태", "state", Object.entries(STATE)) : null),
    el("p", { id: "count", className: "soft", role: "status", tabIndex: -1 }), el("div", { id: "items", className: "items" }),
    el("nav", { id: "pager", className: "row", ariaLabel: "목록 넘기기", hidden: true }, button("이전", turnTo(() => trail.pop())), button("다음", turnTo(by => trail.push(by.value)), "main")),
  ];
  // Shown without asking twice, unless it was looked up with a choice that is gone.
  return Object.assign(nodes, { got: JSON.stringify(asked) === before ? got : null });
}

const turnTo = move => async event => {
  if (turning) return;
  const mine = trail, before = [...trail];
  turning = true;
  move(event.currentTarget);
  const done = await list();
  turning = false;
  if (!done) return void mine.splice(0, mine.length, ...before);
  scrollTo(0, 0);
  $("count")?.focus({ preventScroll: true });
};

/** Whether the page on screen is now the one asked for. */
async function list(ready) {
  const mine = ++search;
  try {
    const got = ready ?? await read();
    // A later search has been sent, or another page is opening.
    if (mine !== search || location.hash !== "#library" || !$("items")) return true;
    const found = got.matched ?? got.videos.length, [back, next] = $("pager").children;
    $("pager").hidden = trail.length < 2 && !got.next;
    back.disabled = trail.length < 2;
    next.disabled = !got.next;
    next.value = got.next ?? "";
    $("count").textContent = got.total ? `${got.total}개 중 ${found}개${$("pager").hidden ? "" : ` · ${got.before + 1}~${got.before + got.videos.length}번째`}` : "아직 영상이 없습니다. 등록에서 추가하세요.";
    $("items").replaceChildren(...got.videos.map(card));
    again(got.videos.some(v => v.job === "running"), list);
    return true;
  } catch (error) { notice(error.message); }
}

function again(running, work) {
  clearTimeout(timer);
  if (running) timer = setTimeout(work, 1500);
}

const TROUBLE = { no_length: "영상 길이를 몰라 확인하지 못했습니다. 등록할 때 길이를 적으면 확인합니다.", too_long: "10분이 넘는 영상은 아직 다시 확인하지 않습니다." };
const STAGE = { speech: "받아쓰기와 번역", sound: "소리만 다시 듣기", screen: "화면 글자 다시 보기" };
const SEEN = { confirmed: ["다시 봐도 같음", "approved"], partly: ["다시 봐도 일부 같음", "pending"], unconfirmed: ["다시 봤을 때 못 찾음", "pending"], unchecked: ["다시 보지 않음", ""] };

/** The words, their translation and the text on screen, each with whether a second, separate look agreed. */
function proof(e) {
  if (!e) return [];
  const said = x => el("li", {}, jump(x), el("div", {}, el("div", {}, x.original), x.korean !== x.original ? el("div", { className: "korean" }, x.korean) : null,
    badge(x.heard ? "소리로도 확인" : "소리로 확인 안 됨", x.heard ? "approved" : "pending")));
  return [
    ...e.trouble.map(t => el("p", { className: "notice" }, TROUBLE[t] || `${STAGE[t.split(":")[0]]}를 끝내지 못했습니다. ${WHY[t.split(":")[1]] || ""}`)),
    e.lines.length ? part(e.language.startsWith("ko") ? "들리는 말" : "들리는 말과 번역",
      el("p", { className: "soft" }, "Gemini가 화면과 소리로 한 번, 소리만으로 한 번 따로 받아 적어 비교했습니다. 사람이 원본과 대조한 것은 아닙니다."),
      el("ul", { className: "moments" }, e.lines.map(said))) : null,
    e.missed.length ? part("받아쓰기에서 빠졌거나 다르게 들린 말", el("ul", { className: "moments" }, e.missed.map(x => el("li", {}, jump(x), el("span", {}, x.text))))) : null,
    e.screen.length ? part("화면에 나온 글자", el("ul", { className: "moments" }, e.screen.map(x => el("li", {}, jump(x), el("div", {}, x.text, " ", badge(...SEEN[x.check])))))) : null,
    e.unsure.length ? part("번역에서 불확실한 것", el("ul", {}, e.unsure.map(u => el("li", {}, u)))) : null,
  ];
}

const part = (title, ...body) => el("section", { className: "panel" }, el("h3", {}, title), ...body);
const jump = m => m.link ? link(m.link, m.at, "jump") : el("span", {}, m.at || "", m.doubt ? el("div", { className: "soft" }, "시각 확인 필요") : null);

function findings(v, a) {
  const missing = a.missing === null ? "영상 길이를 몰라 끝까지 분석했는지 확인할 수 없습니다."
    : a.missing.length ? `분석하지 못한 구간: ${a.missing.map(([s, e]) => `${clock(s)}~${clock(e)}`).join(", ")}` : null;
  return [
    a.health ? el("p", { className: "notice" }, "건강 관련 내용은 출연자의 주장이며 의료 조언이 아닙니다. 치료나 약은 의료진과 상의하세요.") : null,
    missing ? el("p", { className: "notice" }, missing) : null,
    a.frames && a.audio ? null : el("p", { className: "notice" }, `${[a.frames ? "" : "화면", a.audio ? "" : "음성"].filter(Boolean).join("과 ")}을 분석하지 않은 결과입니다.`),
    part("요약", a.summary.map(s => el("p", {}, a.summary.length > 1 ? el("span", { className: "soft" }, `${clock(s.start)}부터 · `) : null, s.text))),
    a.topics.length ? part("주제별 정리", a.topics.map(t => el("div", {}, el("strong", {}, t.title), el("ul", {}, t.points.map(p => el("li", {}, p)))))) : null,
    a.moments.length ? part("시간대별 핵심", el("ul", { className: "moments" }, a.moments.map(m => el("li", {}, jump(m), el("span", {}, m.text))))) : null,
    a.claims.length ? part("출연자의 주장", el("ul", {}, a.claims.map(c => el("li", {},
      el("div", {}, c.text), el("div", { className: "row soft" }, `${c.by || "말한 사람 모름"}의 주장`,
        badge(CHECK[c.check], { supported: "approved", disputed: "bad" }[c.check] || "pending"), c.health ? badge("건강") : null,
        c.at ? jump(c) : null, c.source ? link(c.source, "근거 보기", "jump") : null))))) : null,
    ...proof(a.evidence),
  ];
}

function facts(v, a) {
  return [
    a.review?.plain ? part("쉬운 설명", el("p", { className: "soft" }, `${a.review.reviewer}의 설명`), el("p", { className: "long" }, a.review.plain)) : null,
    a.review?.use ? part("활용", el("p", { className: "soft" }, `${a.review.reviewer}의 제안`), el("p", { className: "long" }, a.review.use)) : null,
    a.people.length ? part("출연자", el("ul", {}, a.people.map(p => el("li", {}, el("strong", {}, p.name), ` · ${p.role} `,
      badge(CERTAINTY[p.certainty], p.certainty === "stated" ? "approved" : "pending"), p.basis ? el("div", { className: "soft" }, p.basis) : null)))) : null,
    a.unverified.length ? part("확인하지 못한 것", el("ul", {}, a.unverified.map(u => el("li", {}, u)))) : null,
    part("출처", el("ul", { className: "soft" }, v.channel ? el("li", {}, `채널: ${v.channel}`) : null, v.language ? el("li", {}, `언어: ${v.language}`) : null,
      el("li", {}, `등록: ${when(v.added)}`), el("li", {}, `분석: ${a.provider} · ${a.model}`), el("li", {}, `분석 시각: ${when(a.analyzed_at)}`),
      el("li", {}, `지시문 버전: ${a.prompt}`), el("li", {}, `저장된 분석: ${v.versions}개`),
      el("li", {}, a.review ? `검수: ${a.review.reviewer} · ${when(a.review.reviewed_at)} · ${a.review.decision === "approved" ? approval(a) : STATE.rejected}` : "검수: 아직 없음 (원본과 대조하지 않음)")),
      a.review?.notes ? el("p", {}, a.review.notes) : null),
  ];
}

function review(v) {
  if (!v.analysis || !analysing()) return null;
  const decide = (text, decision, kind) => button(text, act(async () => {
    await api(`videos/${v.id}/decision`, "POST", { decision });
    await draw();
  }), kind);
  return part("검수", el("p", { className: "soft" }, "1. 검수 자료를 복사해 GPT에 붙여넣습니다. 2. GPT가 준 답을 아래에 넣습니다. GPT가 원본 영상을 봤는지는 이 프로그램이 확인할 수 없습니다."),
    button("GPT 검수 자료 복사", act(async () => {
      const text = JSON.stringify(await api(`videos/${v.id}/packet`), null, 1);
      try { await navigator.clipboard.writeText(text); notice("복사했습니다. GPT에 붙여넣어 주세요."); } catch { save(`review-${v.id}.json`, text); }
    })),
    importer("GPT 검수 결과 넣기", "GPT가 돌려준 JSON을 그대로 넣습니다.", "video-review/1"),
    v.url ? el("div", { className: "row" }, v.analysis.observed ? decide("내가 확인하고 등록", "approved", "main") : el("span", { className: "soft" }, WHY.no_original), decide("반려", "rejected")) : null);
}

function editor(v) {
  const title = el("input", { value: v.title, maxLength: 200, required: true }), tags = el("input", { value: v.tags.join(", ") });
  const note = el("textarea", { value: v.note, maxLength: 5000 });
  const category = el("input", { value: v.category, maxLength: 20, placeholder: "비우면 자동으로 정합니다" });
  category.setAttribute("list", "sections");
  const channel = el("input", { value: v.channel, maxLength: 200 }), language = el("input", { value: v.language, maxLength: 40, placeholder: "예: 한국어" });
  return el("details", {}, el("summary", {}, "제목·분류·태그·채널·메모 고치기"), el("div", {},
    el("form", { className: "pane", onsubmit: act(async () => {
      const change = { note: note.value, channel: channel.value.trim() || null, language: language.value.trim() || null };
      // Only what was changed is kept, so the rest still follows a newer analysis.
      if (title.value.trim() !== v.title) change.title = title.value.trim() || null;
      if (category.value.trim() !== v.category) change.category = category.value.trim() || null;
      const words = [...new Set(tags.value.split(",").map(t => t.trim().replace(/^#/, "")).filter(Boolean))];
      if (words.join() !== v.tags.join()) change.tags = words;
      await api(`videos/${v.id}`, "PATCH", change);
      await draw();
      notice("저장했습니다.");
    }) }, field("제목", title), field("분류 (고르거나 새로 쓰기)", category), el("datalist", { id: "sections" }, v.categories.map(value => el("option", { value }))), field("태그 (쉼표로 구분)", tags), field("채널", channel), field("영상 언어", language), field("내 메모", note), el("button", { className: "main" }, "저장"))));
}

function liking(v) {
  const box = el("select", { onchange: act(async () => {
    await api(`videos/${v.id}`, "PATCH", { interest: Number(box.value) || null });
    notice("관심도를 저장했습니다.");
  }) }, INTEREST.map((name, n) => el("option", { value: n }, name)));
  box.value = v.interest || 0;
  return el("div", { className: "liking" }, field("내 관심도", box));
}

/** The player is asked for only when it is tapped. The link stays, since some owners do not allow playing elsewhere. */
function player(v) {
  if (!v.url) return null;
  if (!watchable(v)) return [el("div", { className: "player" }, picture(v)),
    v.id.startsWith("yt-") ? el("p", { className: "soft" }, "합성 예시라서 재생할 원본이 없습니다.") : link(v.url, "원본 영상 열기", "jump")];
  const box = el("div", { className: v.tall ? "player tall" : "player" }, picture(v));
  if (!["mock", "private"].includes(provider)) box.append(button("▶ 재생", () => box.replaceChildren(el("iframe", {
    src: `https://www.youtube-nocookie.com/embed/${v.id.slice(3)}?autoplay=1&playsinline=1&rel=0`, title: v.title,
    allow: "autoplay; encrypted-media; picture-in-picture; fullscreen",
    referrerPolicy: "strict-origin-when-cross-origin", // YouTube refuses to play for a page it cannot name.
  })), "main"));
  return [box, el("p", { className: "soft" }, link(v.url, "YouTube에서 열기", "jump"), " · 여기서 재생되지 않으면 누르세요.")];
}

async function videoPage(id) {
  const v = await api(`videos/${id}`);
  showMode(v.provider);
  const a = v.analysis, busy = v.job === "running";
  const start = (text, fill, kind) => button(text, act(async () => {
    await api(`videos/${v.id}/analyze`, "POST", { fill });
    await draw();
  }), kind);
  const url = el("input", { type: "url", required: true, placeholder: "https://" });
  // Redrawing only when it is done keeps what is being typed meanwhile.
  const wait = async () => {
    const running = (await api(`videos/${id}`).catch(() => ({ job: "running" }))).job === "running";
    if (location.hash.slice(1) !== id) return;
    if (running) again(true, wait); else await draw();
  };
  again(busy, wait);
  return [
    el("a", { href: "#library", className: "jump" }, "← 목록"),
    el("div", { className: "pane" }, player(v), labels(v), el("h2", {}, v.title),
      v.named ? null : el("p", { className: "notice" }, "아직 제목이 없습니다. 아래의 '고치기'에서 적어 주세요."),
      !v.named && provider === "keep" && watchable(v) ? el("div", { className: "row" }, button("YouTube에서 제목 가져오기", act(async () => {
        const got = await api(`videos/${v.id}/about`, "POST", {});
        await draw();
        notice(got.named ? "제목을 가져왔습니다." : "YouTube에서 제목을 가져오지 못했습니다.");
      })), el("span", { className: "soft" }, "누르면 영상 번호가 YouTube로 갑니다.")) : null,
      v.channel ? el("p", { className: "soft" }, v.channel) : null,
      v.tags.length ? el("p", { className: "soft" }, v.tags.map(t => `#${t}`).join(" ")) : null,
      v.url ? null : el("form", { className: "panel", onsubmit: act(async () => {
        location.hash = (await api(`videos/${v.id}/url`, "POST", { url: url.value })).id;
      }) }, el("p", {}, "원본 영상 주소가 없어 검수 대기로 보관합니다. 주소를 넣으면 등록할 수 있습니다."), field("원본 영상 주소", url), el("button", { className: "main" }, "주소 넣기")),
      busy ? el("p", { role: "status" }, "분석하고 있습니다. 긴 영상은 몇 분 걸립니다.") : null,
      v.error && analysing() ? el("p", { className: "notice" }, WHY[v.error] || WHY.internal,
        v.tries ? el("span", { className: "soft" }, ` 연속 ${v.tries}번 실패, 마지막 시도 ${when(v.tried_at)}`) : null) : null,
      liking(v),
      v.note ? el("p", { className: "panel" }, `내 메모: ${v.note}`) : null),
    a ? el("div", { className: "split" }, el("div", { className: "pane" }, findings(v, a)), el("div", { className: "pane" }, review(v), facts(v, a))) : null,
    editor(v),
    el("div", { className: "row" },
      v.url && !busy && analysing() && provider !== "private" && !REFUSED.includes(v.error) ? [a?.missing?.length ? start("빠진 구간만 분석", true, "main") : null, start(a ? "다시 분석" : "분석하기", false)] : null,
      button("삭제", act(async () => {
        if (!confirm("이 영상의 기록을 모두 지울까요? 되돌릴 수 없습니다.")) return;
        await api(`videos/${v.id}`, "DELETE");
        location.hash = "library";
      }), "danger")),
  ];
}

async function draw() {
  clearTimeout(timer);
  const mine = ++turn, id = location.hash.slice(1);
  let nodes;
  tabs(id);
  try {
    nodes = id === "library" ? await libraryPage() : id === "add" ? await addPage()
      : /^[\w-]+$/.test(id) ? await videoPage(id) : await homePage();
  } catch (error) {
    nodes = [el("p", { className: "notice" }, error.message), button("다시 시도", draw)];
  }
  if (mine !== turn) return;
  $("view").replaceChildren(...nodes.filter(Boolean));
  if ($("items")) await list(nodes.got);
}

// A link shared from another app is only filled in; nothing is sent until the owner registers it.
const sent = new URLSearchParams(location.search);
shared = [sent.get("url"), sent.get("text")].join(" ").match(/https?:\/\/\S+/)?.[0] || "";
if (location.search) history.replaceState(null, "", shared ? "./#add" : "./");

addEventListener("beforeinstallprompt", event => {
  event.preventDefault();
  installer = event;
  $("install").hidden = false;
});
$("install").onclick = async () => {
  $("install").hidden = true;
  await installer?.prompt();
};
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});

addEventListener("hashchange", () => { scrollTo(0, 0); draw(); });
draw();
