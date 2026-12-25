// Run by tests/test_dashboard.py. Synthetic data only.
import assert from "node:assert/strict";
import test from "node:test";
import { build, evidenceLink, readComment, REPO, sessionLink } from "../docs/dashboard/model.js";
import { Feed } from "../docs/dashboard/feed.js";
import { demo } from "../docs/dashboard/demo.js";
import { entries, mask, message } from "../docs/dashboard/help.js";

const NOW = Date.parse("2026-12-25T06:00:00Z");
const view = (change = () => {}) => {
  const data = demo(NOW);
  change(data);
  return build(data.issues, data.comments.map(readComment).filter(Boolean), NOW);
};
const card = (number, change) => view(change).cards.find(c => c.number === number);
const stages = c => c.stages.map(s => s.state).join(" ");

test("each state lands in the right tab", () => {
  const seen = Object.fromEntries(view().cards.map(c => [c.number, `${c.status.tab}: ${c.status.label}`]));
  assert.deepEqual(seen, {
    901: "active: 수신 대기", 903: "past: 후속 #904에서 계속", 904: "active: 실행 중",
    905: "active: 수신함", 906: "trouble: 중단된 것으로 보임", 907: "decide: 내 조치 필요 · 권한",
    908: "decide: 내 조치 필요 · 병합 결정", 910: "done: PR 병합됨 (완료 기록은 없음)",
    912: "done: 완료 · 병합됨", 914: "done: 완료 · 결과 댓글", 915: "past: 중복 지시",
    916: "trouble: 미해결 · 실패", 917: "trouble: 미해결 · 멈춘 이유가 분류되지 않음",
    918: "trouble: 미해결 · 멈춘 이유가 분류되지 않음", 919: "active: AI 해결 중 · GPT 답변 대기",
    920: "active: AI 해결 중 · 작업 재개 대기", 921: "trouble: 미해결 · GPT 답변 없음",
  });
});

test("stages need evidence", () => {
  assert.equal(stages(card(901)), "done todo todo todo todo todo");
  assert.equal(stages(card(904)), "done done done todo todo todo");
  assert.equal(stages(card(908)), "done done done done done todo");
  assert.equal(stages(card(912)), "done done done done done done");
  assert.equal(stages(card(914)), "done done none done none none");
});

test("a heartbeat alone is reported as no visible progress", () => {
  assert.match(card(905).warnings.join(), /알 수 없습니다/);
  assert.deepEqual(card(904).warnings, []);
});

test("an unstarted session, a retry and a late queued record", () => {
  assert.equal(card(901, d => { d.comments[0].body = d.comments[0].body.replaceAll("05:59", "05:50"); })
    .status.label, "세션이 시작되지 않음");
  assert.equal(card(916).attempts, 2);
  assert.equal(card(916).reason, "합성 오류 2");
  const late = card(904, d => { d.comments.find(c => c.body.includes('"AB-904"')).id = 99999; });
  assert.equal(late.status.label, "실행 중");
});

test("a PR that is missing from the list is not guessed", () => {
  const c = card(912, d => { d.issues = d.issues.filter(i => i.number !== 913); });
  assert.equal(c.status.label, "PR 상태 확인 불가");
  assert.equal(c.pull.state, "unknown");
});

test("an open PR without a run record is not hidden", () => {
  const old = d => { d.comments = d.comments.filter(c => !c.issue_url.endsWith("/908")); };
  assert.equal(card(908, old).status.tab, "decide");
  assert.equal(card(908, old).pull.number, 909);
});

test("an open PR still needs approval even when a later issue exists", () => {
  const c = card(903, d => {
    const body = d.comments.find(x => x.body.includes('"AB-903"'));
    body.body = body.body.replace('"reason"', '"pr": 909, "reason"');
  });
  assert.equal(c.status.label, "내 조치 필요 · 병합 결정");
});

test("untrusted input", () => {
  assert.equal(card(907).status.label, "내 조치 필요 · 권한"); // someone else's forged success
  assert.equal(view().broken, 1);
  assert.equal(card(917).session, null);
  assert.equal(card(917).evidence, null);
  assert.equal(sessionLink("session_abc12345/../x"), null);
  for (const bad of ["javascript:alert(1)", "https://github.com.evil.test/x", "https://evil.test/",
    `https://github.com/${REPO}/../../evil/x`, `https://a@github.com/${REPO}/x`, null, {}]) {
    assert.equal(evidenceLink(bad), null);
  }
  assert.ok(evidenceLink(`https://github.com/${REPO}/actions/runs/1`));
});

test("work of another kind shows no title, reason or steps", () => {
  const shown = JSON.stringify(card(918));
  for (const secret of ["표시하면 안 되는 제목", "비공개 단계", "비공개 사유"]) {
    assert.ok(!shown.includes(secret));
  }
});

function server(replies) {
  const calls = [];
  const clock = { now: NOW };
  const feed = new Feed({ now: () => clock.now, fetch: async (url, options) => {
    calls.push({ url, options });
    const r = replies(url, calls.length);
    if (r instanceof Error) throw r;
    return new Response(r.body ?? JSON.stringify(r.items ?? []), {
      status: r.status ?? 200, headers: r.headers ?? {} });
  } });
  return { feed, calls, clock };
}
const reset = ms => String((NOW + ms) / 1000);
const good = url => ({ items: url.includes("/comments") ? demo(NOW).comments : demo(NOW).issues });

test("later reads ask only for changes, without a token", async () => {
  const { feed, calls } = server(good);
  assert.equal(await feed.read(), null);
  await feed.read();
  assert.equal(calls.length, 3);
  assert.match(calls[2].url, /since=/);
  assert.ok(calls.every(c => !("Authorization" in c.options.headers) && c.options.credentials === "omit"));
  await feed.read({ manual: true });
  assert.equal(calls.length, 5);
});

test("pages are followed and a cut list is reported", async () => {
  const { feed, calls } = server(url => ({ ...good(url), headers: { link: '<x>; rel="next"' } }));
  await feed.read();
  assert.equal(calls.length, 10);
  assert.equal(feed.truncated, true);
});

for (const active of [false, true]) test(`automatic reads stay inside 60 requests an hour (active: ${active})`, async () => {
  let left = 60;
  const waits = [];
  const { feed, clock, calls } = server(url => ({ ...good(url),
    headers: { "x-ratelimit-remaining": String(--left), "x-ratelimit-reset": reset(3600e3) } }));
  while (clock.now < NOW + 3600e3) {
    assert.equal(await feed.read(), null);
    waits.push(feed.wait(active));
    clock.now += waits.at(-1);
  }
  assert.ok(left >= 0 && calls.length > 30, `${calls.length} requests`);
  assert.equal(waits[0] === 30e3, active);
  assert.ok(Math.max(...waits) < 240e3, `longest pause ${Math.max(...waits)}`);
});

test("a request without an HTTP reply is traced to its cause", async () => {
  const kind = async (answer, online = true) => {
    const feed = new Feed({ online: () => online, fetch: async (url, options) => answer(url, options) });
    return [(await feed.read())?.kind ?? null, feed.status];
  };
  const fail = () => { throw new TypeError("Failed to fetch"); };
  const probe = options => options.mode === "no-cors";
  assert.deepEqual(await kind(fail, false), ["offline", null]);
  assert.deepEqual(await kind(fail), ["network", null]);
  assert.deepEqual(await kind(() => { throw new DOMException("", "TimeoutError"); }), ["timeout", null]);
  assert.deepEqual(await kind((_, o) => probe(o) ? new Response("") : fail()), ["cors", null]);
  let first = true; // one lost request is repaired inside the same read
  assert.deepEqual(await kind((url, o) => {
    if (probe(o)) return new Response("");
    if (first) { first = false; fail(); }
    return new Response(JSON.stringify(good(url).items));
  }), [null, 200]);
});

test("every card says what to do next and links to something that exists", () => {
  const next = Object.fromEntries(view().cards.map(c => [c.number, `${c.next.to}: ${c.next.text ?? ""}`]));
  assert.match(next[901], /^issue: 세션이 시작되기를/);
  assert.match(next[904], /^issue: .*할 일은 없습니다/);
  assert.match(next[905], /^issue: .*할 일은 없습니다/); // heartbeat only: not reported as working
  assert.match(next[906], /^issue: .*GPT에게 넘깁니다/);
  assert.match(next[907], /^issue: 저장소 설정에서 합성 스위치/);
  assert.match(next[908], /^pull: PR을 검토/);
  assert.equal(next[912], "evidence: ");
  assert.equal(next[910], "pull: ");
  assert.match(next[916], /^issue: GPT 대화창에서/);
  assert.equal(next[903], "child: 후속 #904에서 이어집니다.");
});

test("a question to GPT is not a job for the user, and waiting never looks like progress", () => {
  const c = card(919); // the case of #87
  assert.match(c.next.text, /할 일은 없습니다/);
  assert.equal(c.next.to, "question");
  const edit = (number, change) => card(number, d => {
    const note = d.comments.find(x => x.body.includes(`"id":"Q-${number}-1"`));
    const [head, tail] = note.body.split("gpt-ask:v1 ");
    note.body = `${head}gpt-ask:v1 ${JSON.stringify({ ...JSON.parse(tail.replace(" -->", "")), ...change })} -->`;
  }).status.label;
  const at = min => new Date(NOW - min * 60e3).toISOString();
  assert.equal(edit(919, { due_at: at(1) }), "미해결 · GPT 답변 없음"); // before the watcher notices
  assert.equal(edit(919, { due_at: at(1), fallback: "대안" }), "AI 해결 중 · 작업 재개 대기");
  assert.equal(edit(920, { answered_at: at(50) }), "미해결 · 작업이 재개되지 않음");
  assert.equal(edit(920, { state: "stopped", taken: undefined }), "미해결 · 멈춘 이유가 분류되지 않음");
});

test("only the named kinds are shown as the user's job, and nothing sends them to Claude", () => {
  const { cards } = view();
  for (const c of cards) {
    assert.ok(!/세션을 열|claude\.ai/i.test(c.next.text || ""), c.next.text);
    assert.notEqual(c.next.to, "session");
  }
  const odd = card(907, d => { for (const c of d.comments) c.body = c.body.replace("권한", "아무거나"); });
  assert.equal(odd.status.tab, "trouble");
});

test("every request to the user names cause, action, kind, time and both AIs", () => {
  const { cards } = view();
  for (const c of cards) {
    assert.equal(Boolean(c.ask), c.status.tab === "decide" || /^GPT 대화창에서/.test(c.next.text || ""), c.number);
    if (c.ask) assert.deepEqual(entries(c).map(e => e.ai), ["GPT", "Claude"]);
  }
  const { ask } = card(907);
  assert.deepEqual([ask.who, ask.cause, ask.action, ask.kind, ask.at],
    ["Claude", "설정 변경에 사용자 승인이 필요함", "저장소 설정에서 합성 스위치를 켜세요.", "권한", NOW - 50 * 60e3]);
  const bare = card(908, d => { d.comments = d.comments.filter(c => !c.issue_url.endsWith("/908")); });
  assert.equal(bare.ask.who, null); // no record: not guessed
  const silent = card(917, d => { for (const c of d.comments) c.body = c.body.replace(/"reason":"<b[^"]*",/, ""); });
  assert.match(message(silent, NOW), /원인: 미확인/);
});

test("recorded conversations come first, and only exact addresses count", () => {
  const talk = "https://chatgpt.com/c/01234567-89ab-cdef-0123-456789abcdef";
  const at = body => entries(card(907, d => { d.issues.find(i => i.number === 907).body = body; }));
  assert.deepEqual(at(`대화: ${talk}`)[0], { ai: "GPT", url: talk, known: true });
  for (const bad of ["", "대화: https://chatgpt.com.evil.test/c/01234567-89ab-cdef-0123-456789abcdef",
    `대화: ${talk}?q=x`, "대화: javascript:alert(1)"]) {
    assert.deepEqual(at(bad)[0], { ai: "GPT", url: "https://chatgpt.com/", known: false });
  }
  assert.deepEqual(at("")[1], { ai: "Claude", url: "https://claude.ai/code/session_demo00000907", known: true });
  assert.deepEqual(entries(card(917))[1], { ai: "Claude", url: "https://claude.ai/code", known: false });
});

test("the copied request can be acted on without NEXUS", () => {
  const text = message(card(907), NOW);
  for (const part of ["#907 (W-907)", `${REPO}/issues/907`, "질문 ID: 없음", "원인: 설정 변경에", "합성 스위치",
    "인증·권한: 권한", "다시 조회", "해결로 처리하지 마세요", '"후속: #907"']) assert.ok(text.includes(part), part);
  assert.doesNotMatch(text, /undefined|null|조치했다고/);
  assert.match(message(card(907), NOW, true), /조치했다고 표시함 \(아직 검증되지 않음\)/);
  assert.match(message(card(921), NOW), /질문 ID: Q-921-1[^]*"답변: Q-921-1"/); // the mailbox accepts late answers
  assert.match(message(card(908), NOW), /pull\/909[^]*PR 제목: \[합성\] 합성 PR[^]*충돌[^]*병합 승인이 아닙니다/);
  assert.match(text, /2026-12-25 15:00 한국 시각/);
});

test("secrets and personal numbers are masked, and hidden work stays hidden", () => {
  const key = `AIza${"b1".repeat(18)}`;
  assert.equal(mask(`키 ${key}\n메일 a.b@c.co.kr 전화 010-1234-5678 번호 900101-1234567 비밀번호: abc`),
    "키 [가림] 메일 [가림] 전화 [가림] 번호 [가림] 비밀번호: [가림]");
  const plain = "PR #88 https://github.com/x/y/issues/1 2026-12-25 실행 51795443970";
  assert.equal(mask(plain), plain);
  const text = message(card(918), NOW);
  for (const secret of ["표시하면 안 되는 제목", "비공개 단계", "비공개 사유"]) assert.ok(!text.includes(secret));
});

test("the same action is asked once, and a mark ends with a new record", () => {
  const twin = d => {
    const copy = JSON.parse(JSON.stringify(d.issues.find(i => i.number === 907)));
    d.issues.push({ ...copy, number: 922 });
    const note = d.comments.find(c => c.issue_url.endsWith("/907"));
    d.comments.push({ ...note, id: 99998, issue_url: note.issue_url.replace("907", "922") });
  };
  assert.deepEqual(card(922, twin).ask.also, [907]);
  assert.equal(card(907, twin).status.label, "같은 조치 · #922에 표시");
  assert.equal(card(907, twin).ask, null);
  const later = card(907, d => { d.comments.find(c => c.issue_url.endsWith("/907")).id = 99997; });
  assert.notEqual(later.ask.key, card(907).ask.key);
  const step = card(907, d => { const c = d.comments.find(x => x.issue_url.endsWith("/907"));
    c.body = c.body.replace('"history":[', '"history":[{"at":"2026-12-25T01:00:00Z","event":"accepted"},'); });
  assert.notEqual(step.ask.key, card(907).ask.key);
});

test("a limit waits for the reset and keeps the previous data", async () => {
  let limited = false;
  const { feed } = server(url => limited ? { status: 403, body: "{}", headers: {
    "x-ratelimit-remaining": "0", "x-ratelimit-reset": reset(1200e3) } } : good(url));
  await feed.read();
  const before = feed.comments.size;
  limited = true;
  assert.equal((await feed.read()).kind, "limit");
  assert.equal(feed.comments.size, before);
  assert.equal(feed.readAt, NOW);
  assert.ok(feed.wait() >= 1200e3);
});

test("retry-after, backoff and recovery", async () => {
  let reply = { status: 429, body: "{}", headers: { "retry-after": "300" } };
  const { feed } = server(url => reply ?? good(url));
  await feed.read();
  assert.ok(feed.wait() >= 300e3);
  reply = new TypeError("offline");
  assert.equal((await feed.read()).kind, "network");
  assert.equal(feed.wait(), 30e3);
  for (let i = 0; i < 9; i++) await feed.read();
  assert.equal(feed.wait(), 300e3);
  reply = { status: 500, body: "" };
  assert.equal((await feed.read()).kind, "http");
  assert.equal(feed.status, 500);
  assert.equal(feed.wait(), 1800e3);
  reply = { body: "<html>" };
  assert.equal((await feed.read()).kind, "data");
  reply = null;
  assert.equal(await feed.read(), null);
  assert.equal(feed.wait(), 60e3);
});
