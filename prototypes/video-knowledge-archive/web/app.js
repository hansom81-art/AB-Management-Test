// Everything that comes from an analysis is put on the page as text, never as HTML.
const $ = id => document.getElementById(id);
const STATES = {
  waiting: ["분석 대기", "soft"], analyzing: ["분석 중", "care"], failed: ["분석 실패", "bad"], held: ["검증 대기", "care"],
  review: ["검수 대기", "care"], registered: ["등록됨", "good"], rejected: ["반려", "soft"],
};
const CHECKS = { speaker: ["출연자 주장", "care"], unconfirmed: ["미확인", "bad"], verified: ["독립 검증", "good"] };
const BASIS = { speech: "음성", screen: "화면", both: "음성·화면" };
const LEVEL = { low: "낮음", medium: "보통", high: "높음" };
const ERRORS = {
  no_sample: "시험판에는 이 주소의 합성 자료가 없습니다. 분석 결과 JSON을 가져올 수 있습니다.",
  no_key: "Gemini API 키가 없어 요청을 보내지 않았습니다. 분석 결과 JSON을 가져올 수 있습니다.",
  no_sdk: "google-genai가 설치되어 있지 않습니다.", site: "Gemini 분석은 공개 YouTube 주소만 됩니다. JSON으로 가져오세요.",
  rate_limited: "사용 한도에 걸렸습니다. 나중에 다시 분석하세요.", server: "Gemini 서버 오류입니다. 나중에 다시 분석하세요.",
  bad_answer: "정해진 형식과 다른 답이 와서 쓰지 않았습니다.", no_video: "영상을 볼 수 없다는 답이 왔습니다. 공개 영상인지 확인하세요.",
  timeout: "응답 시간이 지났습니다.", network: "Gemini에 연결하지 못했습니다.", auth: "API 키가 올바르지 않습니다.",
  forbidden: "키 권한이 없거나 접근이 막혔습니다(403).", billing: "결제 문제로 거부되었습니다(402).", bad_request: "요청이 거부되었습니다(400).",
  not_found_there: "모델이나 영상을 찾지 못했습니다(404).", too_long: "8시간이 넘는 영상은 분석하지 않습니다.", blocked: "Gemini가 답을 거부했습니다.",
  incomplete: "답이 중간에 끊겼습니다.", interrupted: "분석 중 프로그램이 꺼졌습니다. 다시 분석하세요.",
  model_changed: "모델이나 지시문이 바뀌었습니다. 전체를 다시 분석하세요.", nothing_missing: "실패한 구간이 없습니다.",
  url: "영상 주소가 올바르지 않습니다.", youtube_id: "영상 하나를 가리키는 YouTube 주소가 아닙니다.", duration: "영상 길이를 확인하세요.",
  busy: "분석 중입니다. 끝난 뒤 다시 하세요.", stale: "그 사이 분석이 바뀌었습니다. 새 검수 자료로 다시 검수하세요.",
  weaker: "영상을 직접 본 분석을 소개 글만 본 결과로 바꿀 수 없습니다.", no_source: "원본 영상을 분석한 결과가 아니어서 등록할 수 없습니다.",
  source_needed: "독립 검증에는 확인한 출처 주소가 필요합니다.", json: "JSON 파일이 아닙니다.", schema: "정해진 형식과 다릅니다.",
  segments: "구간 정보가 맞지 않습니다.", empty: "분석된 내용이 없습니다.", unknown_file: "알 수 없는 종류의 파일입니다.",
  synthetic: "시험판은 합성 자료만 받습니다.", not_real: "합성 자료는 시험판에서만 받습니다.", too_large: "파일이 너무 큽니다.",
};
const say = code => ERRORS[code] || `처리하지 못했습니다 (${code}).`;
let known = { videos: [], categories: [], tags: [] }, drawn = "", timer;

function el(tag, props = {}, ...inside) {
  const made = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) key in made ? made[key] = value : made.setAttribute(key, value);
  made.append(...inside.flat().filter(x => x !== null && x !== undefined && x !== false));
  return made;
}
const badge = ([text, tone]) => el("span", { className: `badge ${tone}` }, text);
const clock = s => (s >= 3600 ? `${Math.floor(s / 3600)}:` : "") + [Math.floor(s / 60) % 60, s % 60].map(n => String(n).padStart(2, "0")).join(":");
const when = text => new Date(text).toLocaleString("ko-KR", { dateStyle: "medium", timeStyle: "short" });
const outside = (href, text) => el("a", { href, target: "_blank", rel: "noopener noreferrer" }, text);

function notice(text) {
  $("notice").textContent = text;
  $("notice").hidden = !text;
  clearTimeout(notice.timer);
  if (text) notice.timer = setTimeout(() => { $("notice").hidden = true; }, 7000);
}
async function api(path, body) {
  let reply;
  try {
    reply = await fetch(path, body === undefined ? {} : { method: "POST", headers: { "X-Archive": "1" }, body: typeof body === "string" ? body : JSON.stringify(body) });
  } catch { throw new Error("프로그램에 연결하지 못했습니다. 실행 중인지 확인하세요."); }
  const value = await reply.json();
  if (!reply.ok) throw new Error(say(value.error) + (value.where ? ` 위치: ${value.where}` : ""));
  return value;
}
const guard = job => async event => {
  event?.preventDefault?.();
  try { await job(event); } catch (problem) { notice(problem.message); }
};

function options(select, first, pairs) {
  const now = select.value;
  select.replaceChildren(el("option", { value: "" }, first), ...pairs.map(([value, text]) => el("option", { value }, text)));
  select.value = pairs.some(([value]) => value === now) ? now : "";
}
const lengthOf = text => {
  if (!text.trim()) return null;
  if (!/^\d{1,3}(:[0-5]\d){1,2}$/.test(text.trim())) throw new Error(ERRORS.duration);
  return text.trim().split(":").reduce((sum, part) => sum * 60 + Number(part), 0);
};
const current = () => decodeURIComponent(location.hash.slice(1));
const nameOf = v => v.analysis?.title || v.url || "제목 없음";

async function refresh() {
  const query = new URLSearchParams({ q: $("q").value, state: $("state").value, category: $("category").value, tag: $("tag").value });
  const asked = refresh.last = {};
  const found = await api(`/api/videos?${query}`);
  if (asked !== refresh.last) return;     // a newer search is already on its way
  known = found;
  $("mode").textContent = known.synthetic ? "시험판: 합성 자료만 다루며 Gemini를 호출하지 않습니다." : "이 PC에만 저장합니다. 추가한 주소는 Gemini로 전송될 수 있습니다.";
  options($("category"), "모든 분류", known.categories.map(c => [c, c]));
  options($("tag"), "모든 태그", known.tags.map(t => [t, t]));
  $("count").textContent = known.total ? `${known.videos.length}개 / 전체 ${known.total}개` : "아직 저장한 영상이 없습니다. 위에 주소를 넣으세요.";
  $("list").replaceChildren(...known.videos.map(v => el("li", {}, el("button", {
    type: "button", ...(v.id === current() ? { "aria-current": "true" } : {}), onclick: () => { location.hash = v.id; },
  }, el("strong", {}, nameOf(v)), el("span", { className: "row wrap" }, badge(STATES[v.state]),
    v.analysis && badge([v.analysis.category, "soft"]), v.analysis?.gaps.length > 0 && badge(["범위 미확인", "bad"]))))));
  clearTimeout(timer);
  if (known.videos.some(v => v.state === "analyzing") || drawn.includes('"analyzing"')) timer = setTimeout(guard(update), 1200);
}
async function update() { await refresh(); await show(); }

async function show(force) {
  const id = current();
  document.body.classList.toggle("reading", Boolean(id));
  for (const button of $("list").querySelectorAll("button")) button.removeAttribute("aria-current");
  const at = known.videos.findIndex(v => v.id === id);
  if (at >= 0) $("list").children[at].firstChild.setAttribute("aria-current", "true");
  if (!id) { drawn = ""; $("detail").replaceChildren(el("p", { className: "soft" }, "목록에서 영상을 고르세요.")); return; }
  const video = await api(`/api/videos/${encodeURIComponent(id)}`);
  const text = JSON.stringify(video);
  if (id !== current() || (text === drawn && !force)) return;   // keeps a half-written form while nothing changed
  drawn = text;
  $("detail").replaceChildren(...page(video));
}

function time(video, item) {
  if (!item.time_ok) return el("span", { className: "time bad", title: "분석한 구간을 벗어난 시각" }, `${clock(item.at)}?`);
  return video.site === "youtube" ? el("span", { className: "time" }, outside(`${video.url}&t=${item.at}s`, clock(item.at)))
    : el("span", { className: "time" }, clock(item.at));
}
const act = (video, action, body) => guard(async () => { await api(`/api/videos/${encodeURIComponent(video.id)}/${action}`, body()); await update(); });

function page(video) {
  const a = video.analysis, busy = video.state === "analyzing";
  const again = video.url && el("div", { className: "row wrap form" },
    el("button", { type: "button", disabled: busy, onclick: act(video, "analyze", () => ({})) }, a ? "전체 다시 분석" : "다시 분석"),
    a && video.error && el("button", { type: "button", disabled: busy, onclick: act(video, "analyze", () => ({ missing: true })) }, "실패한 구간만 다시 분석"));
  const top = [
    el("button", { type: "button", className: "back", onclick: () => { location.hash = ""; } }, "← 목록"),
    el("h2", {}, nameOf(video)),
    el("p", { className: "row wrap" }, badge(STATES[video.state]), a && badge([a.category, "soft"]), a?.synthetic && badge(["합성 자료", "soft"])),
    video.url && el("p", {}, outside(video.url, "원본 열기")),
    video.error && el("p", { className: "box bad" }, (a?.gaps.length ? "일부 구간 실패: " : a ? "마지막 분석 실패, 이전 결과를 유지함: " : "") + say(video.error)),
  ];
  if (!a) return [...top, again].filter(Boolean);
  const gap = ([from, to]) => `${clock(from)}부터 ${to === null ? "끝까지(길이 모름)" : clock(to)}`;
  return [...top,
    video.state === "held" && el("p", { className: "box care" }, "영상 원본을 직접 분석한 결과가 아닙니다. 원본을 분석하기 전에는 등록할 수 없습니다."),
    a.gaps.length > 0 && el("p", { className: "box care" }, `분석을 확인하지 못한 범위: ${a.gaps.map(gap).join(", ")}`),
    a.health && el("p", { className: "box care" }, "건강 관련 내용입니다. 출연자의 말을 정리한 기록이며 의료 조언이 아닙니다."),
    el("h3", {}, "요약"), el("p", { className: "text" }, a.summary),
    a.topics.length > 0 && el("h3", {}, "주제별 정리"),
    ...a.topics.map(t => el("div", {}, el("p", {}, el("strong", {}, t.title)), el("ul", { className: "points" }, t.points.map(p => el("li", {}, p))))),
    a.moments.length > 0 && el("h3", {}, "시간대별 핵심"),
    el("ul", { id: "moments" }, a.moments.map(m => el("li", {}, time(video, m), ` ${m.text} `, el("span", { className: "soft" }, `(${BASIS[m.basis]})`)))),
    a.people.length > 0 && el("h3", {}, "출연자"),
    el("ul", {}, a.people.map(p => el("li", {}, p.name, p.role && ` · ${p.role} `, " ", !p.certain && badge(["불확실", "bad"]), el("span", { className: "soft" }, ` ${p.basis}`)))),
    a.claims.length > 0 && el("h3", {}, "주장과 확인 상태"),
    el("ul", { id: "claims" }, a.claims.map(c => el("li", { className: "claim" }, el("span", {}, c.text),
      el("span", { className: "row wrap" }, badge(CHECKS[c.status]), c.health && badge(["건강", "care"]), time(video, c), el("span", { className: "soft" }, c.speaker || "말한 사람 불명"),
        c.source && outside(c.source, "확인한 출처"))))),
    a.unconfirmed.length > 0 && el("h3", {}, "확인하지 못한 내용"),
    el("ul", { className: "points" }, a.unconfirmed.map(t => el("li", {}, t))),
    el("p", { className: "row wrap form" }, a.tags.map(t => el("button", { type: "button", onclick: guard(async () => { $("tag").value = t; location.hash = ""; await refresh(); }) }, `#${t}`))),
    review(video), edit(video), el("h3", {}, "근거"), source(video), again,
    video.old.length > 0 && el("details", {}, el("summary", {}, `이전 분석 ${video.old.length}개`),
      video.old.map(o => el("div", { className: "box" }, el("p", {}, `${when(o.analysis.source.analyzed_at)} · ${o.analysis.source.model}`), el("p", { className: "text" }, o.analysis.summary)))),
  ].filter(Boolean);
}

function source(video) {
  const { source: s, confidence } = video.analysis, r = video.review;
  const rows = [["분석", `${s.provider} · ${s.model}`], ["지시문", s.prompt || "없음"], ["분석 시각", when(s.analyzed_at)],
    ["원본 분석", s.provider === "mock" ? "모의 (실제 영상을 보지 않음)" : s.watched ? (s.provider === "manual" ? "예 (가져온 파일의 표시)" : "예") : "아니오"], ["신뢰도", `${LEVEL[confidence]} (모델의 자체 평가)`],
    ["검수", r ? `${r.decision === "approve" ? "승인" : "반려"} · ${r.reviewer} (자가 표시) · ${when(r.at)}` : "없음"], r?.note && ["검수 의견", r.note]];
  return el("dl", { className: "meta" }, rows.filter(Boolean).flatMap(([k, v]) => [el("dt", {}, k), el("dd", {}, v)]));
}

function review(video) {
  if (video.state === "analyzing") return null;
  const a = video.analysis, note = el("textarea", { rows: 2, maxLength: 1000, value: video.review?.note || "" });
  const marks = a.claims.map(c => [el("select", {}, Object.entries(CHECKS).map(([value, [text]]) => el("option", { value, selected: value === c.status }, text))),
    el("input", { inputMode: "url", placeholder: "독립 검증 출처 주소", value: c.source || "" })]);
  const send = decision => act(video, "review", () => ({
    digest: video.digest, decision, reviewer: "직접 확인", note: note.value,
    checks: Object.fromEntries(marks.map(([status, from], n) => [n, { status: status.value, source: status.value === "verified" ? from.value.trim() : null }])),
  }));
  return el("details", { open: video.state === "review" }, el("summary", {}, "검수"),
    marks.map(([status, from], n) => el("div", { className: "form" }, el("label", {}, a.claims[n].text, status), from)),
    el("label", { className: "form" }, "검수 의견", note),
    el("div", { className: "row wrap form" },
      el("button", { type: "button", className: "main", disabled: !a.source.watched || !video.url, onclick: send("approve") }, "승인하고 등록"),
      el("button", { type: "button", onclick: send("reject") }, "반려")));
}

function edit(video) {
  if (video.state === "analyzing") return null;
  const a = video.analysis;
  const title = el("input", { value: a.title, maxLength: 200 }), summary = el("textarea", { rows: 6, maxLength: 3000, value: a.summary });
  const category = el("select", {}, known.categories.map(c => el("option", { value: c, selected: c === a.category }, c)));
  const tags = el("input", { value: a.tags.join(", ") }), note = el("textarea", { rows: 2, maxLength: 1000, value: video.note });
  const changes = () => {
    const now = { title: title.value, summary: summary.value, category: category.value, tags: tags.value.split(",").map(t => t.trim()).filter(Boolean), note: note.value };
    const was = { ...a, note: video.note };
    return Object.fromEntries(Object.entries(now).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(was[k])));
  };
  return el("details", {}, el("summary", {}, "수정"), el("form", { className: "form", onsubmit: act(video, "edit", changes) },
    [["제목", title], ["요약", summary], ["분류", category], ["태그 (쉼표로 구분)", tags], ["내 메모", note]].map(([text, box]) => el("label", { className: "form" }, text, box)),
    el("button", { className: "main" }, "저장")));
}

$("add").addEventListener("submit", guard(async () => {
  const made = await api("/api/videos", { url: $("url").value, duration: lengthOf($("length").value) });
  $("add").reset();
  if (!made.new) notice("이미 저장된 영상입니다. 새로 만들지 않았습니다.");
  location.hash = made.id;
  await update();
}));
$("file").addEventListener("change", guard(async () => {
  const [file] = $("file").files;
  if (!file) return;
  try {
    const { items } = await api("/api/import", await file.text());
    const refused = items.filter(i => i.result === "refused"), same = items.filter(i => i.result === "same");
    notice(`반영 ${items.length - refused.length - same.length}개, 변화 없음 ${same.length}개, 거부 ${refused.length}개.` + (refused.length ? ` ${say(refused[0].error)}` : ""));
  } finally { $("file").value = ""; }
  await update();
}));
let typing;
$("q").addEventListener("input", () => { clearTimeout(typing); typing = setTimeout(guard(refresh), 200); });
for (const id of ["state", "category", "tag"]) $(id).addEventListener("change", guard(refresh));
addEventListener("hashchange", guard(async () => { await show(true); scrollTo(0, 0); if (current()) $("detail").focus({ preventScroll: true }); }));
options($("state"), "모든 상태", Object.entries(STATES).map(([value, [text]]) => [value, text]));
guard(update)();
