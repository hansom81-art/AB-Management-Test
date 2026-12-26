const $ = id => document.getElementById(id);
const STATE = { queued: ["기다리는 중", ""], running: ["만드는 중", "go"], done: ["완료", "ok"], failed: ["실패", "bad"], cancelled: ["멈춤", ""] };
const KIND = { image: "이미지", video: "영상" };
const cards = new Map();
let timer = 0;

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter(Boolean));
  return node;
}

function notice(text) {
  $("notice").textContent = text;
  $("notice").hidden = !text;
  clearTimeout(notice.timer);
  if (text) notice.timer = setTimeout(() => notice(""), 6000);
}

async function api(method, path, body) {
  let reply;
  try {
    reply = await fetch(path, { method, headers: { "X-Media": "1" }, body: body && JSON.stringify(body) });
  } catch {
    throw new Error("제작 프로그램에 연결하지 못했습니다. 컴퓨터와 프로그램이 켜져 있는지 확인해 주세요.");
  }
  const value = await reply.json();
  if (reply.status === 401 && path !== "/api/session") show(false);
  if (!reply.ok) throw new Error(value.error);
  return value;
}

function show(signedIn) {
  $("login").hidden = signedIn;
  $("studio").hidden = !signedIn;
}

// Every action reports its own failure and cannot be sent twice by a double tap.
const act = work => async event => {
  event.preventDefault();
  const by = event.submitter || event.currentTarget;
  if (by.disabled) return;
  by.disabled = true;
  try { await work(); } catch (error) { notice(error.message); } finally { by.disabled = false; }
};
const button = (text, work, className = "") => el("button", { type: "button", className, onclick: act(work) }, text);

const length = s => s < 60 ? `${Math.round(s)}초` : `${Math.floor(s / 60)}분 ${Math.round(s % 60)}초`;

function progress(job, now) {
  if (job.state !== "running") return null;
  const passed = now - job.started;
  // The first step also includes loading, so no guess before the second.
  const left = job.done > 1 ? ` · 약 ${length(passed / job.done * (job.total - job.done))} 남음` : "";
  return [el("progress", { max: job.total || 1, value: job.done, ariaLabel: "진행" }),
    el("p", { className: "soft" }, `${job.done}/${job.total}단계 · ${length(passed)} 지남${left}`)];
}

function card(job, now) {
  const [word, look] = STATE[job.state], file = `/api/jobs/${job.id}/file`;
  const node = el("article", { className: "panel" },
    el("p", {}, el("span", { className: `badge ${look}` }, word), el("span", { className: "badge" }, KIND[job.kind])));
  if (job.state === "done") {
    node.append(job.kind === "image" ? el("img", { src: file, alt: job.prompt, loading: "lazy" })
      : el("video", { src: file, controls: true, playsInline: true, loop: true, preload: "metadata" }));
  }
  node.append(el("p", {}, job.prompt), ...(progress(job, now) || []));
  if (job.error) node.append(el("p", {}, job.error));
  const row = el("div", { className: "row" });
  if (job.state === "done") {
    node.append(el("p", { className: "soft" }, `${length(job.finished - job.started)} 걸림 · 추가 비용 0원`));
    row.append(el("a", { className: "button", href: file, download: `${job.id}.${job.kind === "image" ? "png" : "mp4"}` }, "저장"));
    if (job.kind === "image") row.append(button("영상으로 만들기", () => add({ kind: "video", prompt: job.prompt, source: job.id })));
  }
  if (["queued", "running"].includes(job.state)) row.append(button("멈추기", () => api("POST", `/api/jobs/${job.id}/stop`).then(refresh)));
  else row.append(button("삭제", async () => {
    if (!confirm("이 결과를 지울까요? 되돌릴 수 없습니다.")) return;
    await api("DELETE", `/api/jobs/${job.id}`);
    await refresh();
  }, "danger"));
  node.append(row);
  return node;
}

async function add(request) {
  await api("POST", "/api/jobs", request);
  notice("요청했습니다. 이 화면을 닫아도 계속 만듭니다.");
  await refresh();
}

async function refresh() {
  clearTimeout(timer);
  let busy = true;
  try {
    const { jobs, now } = await api("GET", "/api/jobs");
    show(true);
    $("problem").hidden = true;
    // Only changed cards are replaced, so a playing video is not interrupted.
    for (const [id, old] of cards) if (!jobs.some(j => j.id === id)) { old.node.remove(); cards.delete(id); }
    jobs.forEach((job, i) => {
      const mark = JSON.stringify(job) + (job.state === "running" ? now : "");
      const old = cards.get(job.id);
      if (old?.mark !== mark) {
        const node = card(job, now);
        old?.node.replaceWith(node);
        cards.set(job.id, { mark, node });
      }
      const { node } = cards.get(job.id);
      if ($("jobs").children[i] !== node) $("jobs").insertBefore(node, $("jobs").children[i] || null);
    });
    $("empty").hidden = jobs.length > 0;
    busy = jobs.some(j => ["queued", "running"].includes(j.state));
  } catch (error) {
    if (!$("login").hidden) return;
    $("problem").textContent = error.message;
    $("problem").hidden = false;
  }
  timer = setTimeout(refresh, document.hidden ? 60000 : busy ? 3000 : 20000);
}

async function machine() {
  const now = await api("GET", "/api/check");
  $("machine").textContent = `${now.gpu.length ? now.gpu.join(", ") : "GPU 없음(CPU로 만들어 오래 걸립니다)"} · 남은 메모리 ${now.ram_free_gb}GB · 남은 디스크 ${now.disk_free_gb}GB`;
  if (now.problems.length) notice(now.problems.join(" "));
}

async function start() {
  await refresh();
  if (!$("studio").hidden) await machine().catch(error => notice(error.message));
}

$("login").onsubmit = act(async () => {
  await api("POST", "/api/session", { code: $("code").value });
  $("code").value = "";
  show(true);
  await start();
});
$("ask").onsubmit = act(async () => {
  await add({ kind: $("kind").value, prompt: $("prompt").value, size: $("size").value });
  $("prompt").value = "";
});
document.addEventListener("visibilitychange", () => { if (!document.hidden && !$("studio").hidden) refresh(); });
start();
