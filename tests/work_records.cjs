// The rules and the server of the personal work records, with made-up accounts and days. Run by tests/test_work_records.py.
const assert = require("node:assert/strict");
const { world, OWNER, OTHER } = require("./shared_schedule_world.cjs");
const reach = more => ({ chats: "ok", web: "ok", files: "none", voice: "none", full: "no", ...more });
const item = more => ({ type: "action", title: "가상 조치", topic: "시설", text: "가상 내용", state: "doing", sure: "yes", from: "가상 대화", due: "", ...more });
const room = (day, more) => ({ title: `${Number(day.slice(5, 7))}/${Number(day.slice(8))}`, ref: `room-${day}`, began: day, count: 1, only: true, ...more });
const op = (n, more = {}, body = {}) => ({ id: `rec-test-${n}`, day: "2026-12-21", how: "daily", at: "2026-12-21T22:00:00Z", ...more,
  body: JSON.stringify({ synthetic: true, result: "ok", room: room(/^20\d\d-\d\d-\d\d$/.test(more.day) ? more.day : "2026-12-21"), summary: `요약 ${n}`, scope: reach(), excluded: { personal: 1, sensitive: 0 }, items: [item()], ...body }) });
const fix = (n, body, more = {}) => ({ id: `fix-test-${n}`, day: "2026-12-21", how: "fix", at: "2026-12-22T03:00:00Z", ...more, body: JSON.stringify({ synthetic: true, item: { type: "action", title: "가상 조치" }, ...body }) });

(async () => {
  const R = await import("../docs/workspace/records.js");
  const run = (...ops) => R.replayDays(ops), day = (...ops) => run(...ops).days.get("2026-12-21"), only = (...ops) => R.itemsOf(day(...ops))[0];

  // The date that a person types.
  for (const [text, want] of [["12/21", "2026-12-21"], ["12월 21일", "2026-12-21"], ["1221", "2026-12-21"], ["2026-12-21", "2026-12-21"], ["2026년 12월 21일", "2026-12-21"], ["어제", "2026-12-27"], ["오늘", "2026-12-28"], ["그제", "2026-12-26"],
    ["12/29", "2025-12-29"], ["12/28", "2026-12-28"], ["2/29", "2024-02-29"], ["2/30", null], ["2026-12-29", null], ["13/1", null], ["", null], ["내일", null], ["constructor", null], ["12/21 업무", null]]) assert.equal(R.dayFrom(text, "2026-12-28"), want, text);
  assert.equal(R.dayFrom("어제", "2027-01-01"), "2026-12-31");
  assert.equal(R.dayFrom("12/31", "2027-01-01"), "2026-12-31");

  // Success is never claimed for less than was reached.
  for (const [want, body] of [["ok", {}], ["none", { result: "none", items: [] }], ["part", { items: [] }], ["part", { result: "part" }], ["fail", { result: "fail", items: [], scope: {} }],
    ["part", { result: "none", items: [], scope: reach({ chats: "part" }) }], ["part", { result: "none", items: [], scope: reach({ files: "no" }) }], ["part", { scope: undefined }], ["part", { scope: reach({ web: "몰라" }) }],
    ["ok", { result: "none" }], ["part", { result: "fail" }], ["part", { items: [item(), item({ title: "전화 010-1234-5678" })] }], ["part", { summary: "환자 관련" }]]) assert.equal(day(op(1, {}, body)).result, want, JSON.stringify(body));
  assert.equal(day(op(1, { at: "2026-12-21T09:00:00Z" })).result, "part", "the day was not over");
  assert.equal(day(op(1, {}, { result: "none", items: [], scope: { chats: "none", web: "none", files: "none", voice: "none" } })).result, "part", "nothing was searched");
  // What a failed or poorer run leaves behind, and what a better one completes.
  const fail = n => op(n, {}, { result: "fail", items: [], scope: {}, summary: "실패" }), part = n => op(n, {}, { result: "part" }), none = n => op(n, {}, { result: "none", items: [], summary: "" });
  for (const [want, ...ops] of [["ok", op(1), fail(2)], ["ok", fail(1), op(2)], ["ok", op(1), part(2)], ["ok", part(1), op(2)], ["part", part(1), none(2)], ["none", none(1), fail(2)], ["part", none(1), part(2)],
    ["none", none(1), op(2, {}, { result: "part", items: [] })], ["part", part(1), fail(2)], ["none", fail(1), none(2)]]) assert.equal(day(...ops).result, want, JSON.stringify(ops.map(o => o.id)));
  assert.equal(day(op(1), fail(2)).summary, "요약 1");
  assert.equal(day(op(1), part(2)).summary, "요약 1");

  // Refused rows change nothing and are pointed out. Real records are refused until the owner allows them.
  for (const [why, bad] of [[/오지 않은/, op(1, { day: "2026-12-23" })], [/날짜가/, op(1, { day: "12/21" })], [/날짜가/, op(1, { day: "2026-02-30" })], [/실행/, op(1, { how: "auto" })], [/시각/, op(1, { at: "" })], [/ID/, op("가")], [/읽을 수/, { ...op(1), body: "{" }], [/읽을 수/, { ...op(1), body: "[]" }],
    [/읽을 수/, { ...op(1), body: "" }], [/너무 큼/, { ...op(1), body: " ".repeat(45001) }], [/승인/, op(1, {}, { synthetic: false })], [/승인/, op(1, {}, { synthetic: undefined })], [/수집 결과/, op(1, {}, { result: "miss" })], [/수집 결과/, op(1, {}, { result: "toString" })], [/정해지지/, op(1, {}, { personal: ["비밀"] })],
    [/80개/, op(1, {}, { items: Array(81).fill(item()) })], [/목록/, op(1, {}, { items: {} })], [/찾지 못함/, fix(1, { drop: true })]]) {
    const got = run(bad);
    assert.equal(got.days.size, 0, String(why)); assert.equal(got.odd.length, 1); assert.match(got.odd[0].why, why);
  }
  assert.equal(R.replayDays([op(1, {}, { synthetic: false })], true).days.size, 1);

  // Personal and private things: never shown, never quoted.
  for (const secret of ["010-1234-5678", "900101-1234567", "이름@example.com", "비밀번호: abcd", "환자 이송", "1234-5678-1234-5678"]) for (const k of ["title", "text", "from", "topic"]) {
    const d = day(op(1, {}, { items: [item({ [k]: secret })] }));
    assert.equal(R.itemsOf(d).length, 0, `${k} ${secret}`); assert.match(d.runs[0].held[0].why, /민감정보/); assert.ok(!JSON.stringify([...d.items, d]).includes(secret));
  }
  for (const bad of [item({ type: "personal" }), item({ person: "개인" }), item({ state: "끝" }), item({ sure: undefined }), item({ title: " !" }), item({ text: 3 }), item({ text: "가".repeat(1001) }), null, "글"]) assert.equal(R.itemsOf(day(op(1, {}, { items: [bad, item()] }))).length, 1, JSON.stringify(bad));

  // Sure only with a source; done only when sure; no day is guessed.
  assert.deepEqual([only(op(1, {}, { items: [item({ from: "" })] })).sure, R.wordOf(only(op(1, {}, { items: [item({ state: "done", sure: "no" })] })))[0], R.wordOf(only(op(1, {}, { items: [item({ state: "done" })] })))[0]], ["no", "완료 여부 미확인", "완료"]);
  assert.deepEqual([only(op(1, {}, { items: [item({ type: "next", due: "금요일쯤" })] })).due, only(op(1, {}, { items: [item({ type: "next" })] })).notes[0]], ["", "날짜 미정"]);

  // The same day again: once per item, with a history. Rows sent twice count once.
  const twice = day(op(1), op(1), op(2), op(3, {}, { items: [item({ title: "가상  조치!", state: "done" }), item({ title: "새 조치" })] }));
  assert.equal(R.itemsOf(twice).length, 2);
  assert.deepEqual(twice.runs.map(r => [r.added, r.changed, r.same]), [[1, 0, 0], [0, 0, 1], [1, 1, 0]]);
  assert.deepEqual(R.itemsOf(twice)[0].history.map(h => h.changes), [[], [["state", "doing", "done"]]]);
  assert.equal(R.itemsOf(day(op(1), op(2, {}, { items: [] }))).length, 1, "found less: nothing is lost");
  // Kept: what was confirmed, done, or corrected by a person.
  const keeps = (more, ...first) => only(...first, op(9, {}, { items: [item(more)] }));
  let x = keeps({ text: "다름", sure: "no" }, op(1));
  assert.deepEqual([x.text, x.sure], ["가상 내용", "yes"]); assert.match(x.notes[0], /미확인 내용/);
  x = keeps({ state: "doing", text: "다름" }, op(1, {}, { items: [item({ state: "done" })] }));
  assert.deepEqual([x.state, x.text], ["done", "다름"]); assert.match(x.notes[0], /완료라고 한 뒤/);
  x = keeps({ state: "doing" }, op(1, {}, { items: [item({ state: "done", sure: "no" })] })); // "done" was only a guess
  assert.deepEqual([x.state, x.sure, x.notes], ["doing", "yes", []]);
  x = keeps({ text: "" }, op(1));
  assert.equal(x.text, "가상 내용");
  x = keeps({ text: "다시 수집", topic: "문서" }, op(1), fix(1, { set: { text: "사람이 고침" } }));
  assert.deepEqual([x.text, x.topic, x.history.length], ["사람이 고침", "문서", 3]); assert.match(x.notes[0], /정정한 내용과 다름: 내용/);
  x = keeps({}, op(1), fix(1, { set: { title: "새 이름" } })); // collected again under the old name
  assert.equal(x.title, "새 이름");
  assert.equal(R.itemsOf(day(op(1), fix(1, { set: { title: "새 이름" } }), op(9, {}, { items: [item({ title: "새 이름" })] }))).length, 1);
  assert.equal(R.itemsOf(day(op(1), fix(1, { drop: true }), op(9))).length, 0, "taken out stays out");
  for (const [why, body] of [[/민감/, { set: { text: "010-1234-5678" } }], [/출처/, { set: { from: "" } }], [/예정일/, { set: { due: "내일" } }], [/칸/, { set: { day: "2026-12-20" } }], [/칸/, {}], [/바뀐/, { set: { text: "가상 내용" } }], [/찾지/, { item: { type: "talk", title: "가상 조치" }, drop: true }], [/제목이 없음/, { set: { title: "" } }]]) {
    const got = run(op(1), fix(1, body)); assert.match(got.odd[0].why, why); assert.equal(R.itemsOf(got.days.get("2026-12-21"))[0].history.length, 1);
  }
  assert.match(only(op(1), op(2, {}, { items: [item({ title: "가상 조치 마무리" })] })).title, /가상/);
  assert.match(R.itemsOf(day(op(1), op(2, {}, { items: [item({ title: "가상 조치 마무리" })] })))[1].notes[0], /같은 일일 수/);

  // The one chat that is titled with the day. Without every proof nothing from it is confirmed or complete.
  const from = r => day(op(1, {}, { room: r }));
  for (const [why, r] of [[/2개/, { count: 2 }], [/섞였을/, { only: false }], [/섞였을/, { only: undefined }], [/ID를/, { ref: undefined }], [/연도/, { began: undefined }], [/수를/, { count: undefined }]]) {
    const d = from(room("2026-12-21", r)); assert.deepEqual([d.result, R.itemsOf(d)[0].sure], ["part", "no"], String(why)); assert.match(d.runs[0].doubts.join(), why);
  }
  for (const [why, r] of [[/제목이/, room("2026-12-20")], [/제목이/, { title: "12/21 업무" }], [/제목이/, undefined], [/다른 해/, room("2026-12-21", { began: "2025-12-21" })]]) assert.match(run(op(1, {}, { room: r })).odd[0].why, why);
  assert.deepEqual([from(room("2026-12-21", { count: 0 })).result, from(room("2026-12-21", { count: 0 })).items.size, from(room("2026-12-21", { title: "12/21 " })).result], ["fail", 0, "ok"]);
  x = day(op(1), op(2, {}, { room: room("2026-12-21", { ref: "another-room" }), items: [item({ title: "다른 방" })] }));
  assert.match(x.runs[1].doubts[0], /ID가 다름/); assert.deepEqual(R.itemsOf(x).map(i => i.sure), ["yes", "no"]);
  assert.equal(only(op(1, {}, { room: room("2026-12-21", { only: false }) }), op(2)).sure, "yes", "proved later");
  // Saved by GPT inside the chat itself (#302): nothing was searched, so there is no chat to prove. Its own title and id are not known there.
  const here = (n, items, more, body) => op(n, { how: "chat", at: "2026-12-21T09:00:00Z", ...more }, { room: undefined, items, ...body });
  x = day(here(1, [item()]));
  assert.deepEqual([R.itemsOf(x)[0].sure, x.result, x.runs[0].doubts], ["yes", "part", []], "sure, but the day was not over");
  assert.equal(day(here(1, [item()]), here(2, [item({ title: "늦은 말" })], { at: "2026-12-22T01:00:00Z" })).result, "ok");
  assert.equal(day(here(1, [item()], { at: "2026-12-22T01:00:00Z" }, { scope: reach({ files: "no" }) })).result, "part");
  assert.match(run(here(1, [item()], {}, { room: { title: "12/20" } })).odd[0].why, /제목이/, "a title that is known has to be this day");
  assert.equal(day(here(1, [item()], {}, { room: { title: "12/21" } })).runs[0].doubts.length, 0);
  assert.equal(only(op(1, {}, { room: undefined })), undefined, "a search from outside still has to prove its chat");
  // A new year: the title of 31 December, collected on 1 January.
  assert.equal(run(op(1, { day: "2026-12-31", at: "2026-12-31T22:00:00Z" })).days.get("2026-12-31").result, "ok");

  // Calls join the same day, and say nothing about how far the chat was read.
  const calls = (n, items, more) => op(n, { how: "call" }, { room: undefined, scope: { calls: "ok" }, excluded: { personal: 2, unsure: 1 }, items, ...more });
  x = day(calls(1, [item()]));
  assert.deepEqual([x.result, x.calls, x.items.size, R.missedDays(run(calls(1, [item()])).days, "2026-12-21", "2026-12-22")], [null, "ok", 1, ["2026-12-21"]]);
  x = day(op(1), calls(2, [item({ state: "done" }), item({ title: "통화에서 나온 일", type: "todo" })]));
  assert.deepEqual([x.result, x.calls, x.items.size, R.itemsOf(x)[0].state], ["ok", "ok", 2, "done"]);
  assert.equal(day(calls(1, [], { result: "none", scope: {} })).calls, "part");

  // To the shared schedule: once, moved, cancelled, done; nothing guessed; a person has the last word.
  const S = await import("../docs/workspace/schedule.js"), P = await import("../docs/workspace/recordplan.js");
  const visit = more => item({ type: "next", title: "업체 방문", state: "plan", due: "2026-12-29", time: "14:00", end: "15:00", place: "1층", who: "팀원 A", text: "공유하지 않을 내용", from: "공유하지 않을 출처", ...more });
  const on = (d, ...items) => op(`d${d}`, { day: `2026-12-${d}`, at: `2026-12-${Number(d) + 1}T01:00:00Z` }, { items });
  const book = [], sync = (...ops) => { const got = P.planSync(run(...ops).days, book, "팀원 A", "2026-12-28T01:00:00Z"); book.push(...got.ops); return Object.values(got.marks).map(m => m.join(": ")); };
  const events = () => S.replay(book.map(o => S.opsOf([Object.values(S.PLAN_COLUMNS), S.rowOf(o)])[0])), ev = () => [...events().events.values()].map(e => [e.start, e.state]);
  assert.match(sync(on(21, visit()))[0], /^등록: 공동 달력에 등록/);
  assert.match(sync(on(21, visit()), on(22, visit()))[1], /^등록: 공동 달력에 있음/); // told again on another day
  assert.deepEqual([book.length, ev(), events().odd], [1, [["2026-12-29 14:00", "plan"]], []]);
  assert.ok(!JSON.stringify(book).includes("공유하지 않을"));
  assert.match(sync(on(21, visit()), on(22, visit({ due: "2026-12-30" })))[0], /^확인 필요: 2026-12-29의 같은 일정을/); // moved or another? asked
  assert.equal(book.length, 1);
  const moved = [on(21, visit()), on(22, visit({ due: "2026-12-30", was: "2026-12-29", time: "", end: "" }))];
  sync(...moved); assert.deepEqual(ev(), [["2026-12-30", "plan"]]); // the old hour is not carried over
  assert.match(sync(...moved)[0], /있음. 뒤에 2026-12-30로 바뀜/); assert.equal(book.length, 2);
  sync(...moved, on(23, visit({ due: "2026-12-30", state: "done", time: "", end: "" }))); assert.deepEqual(ev(), [["2026-12-30", "done"]]);
  book.length = 0;
  sync(on(21, visit())); sync(on(21, visit()), on(22, visit({ state: "off", due: "" }))); assert.deepEqual(ev(), [["2026-12-29 14:00", "off"]]);
  assert.match(sync(on(21, visit()), on(22, visit({ state: "off", due: "" })))[0], /^취소/); assert.equal(book.length, 2);
  // The same words saved inside the chat reach the calendar, and a later correction there moves them.
  book.length = 0;
  assert.match(sync(here(1, [visit()]))[0], /^등록/); assert.deepEqual(ev(), [["2026-12-29 14:00", "plan"]]);
  sync(here(1, [visit()]), here(2, [visit({ due: "2026-12-30", was: "2026-12-29" })])); assert.deepEqual(ev(), [["2026-12-30 14:00", "plan"]]);
  // Not settled: never on the calendar.
  book.length = 0;
  for (const [why, more] of [[/미확인/, { sure: "no" }], [/날짜 미정/, { due: "" }], [/참고로만/, { state: "info" }], [/취소할/, { state: "off", due: "" }], [/미확인/, { from: "" }]]) { assert.match(sync(on(21, visit(more)))[0], why); assert.equal(book.length, 0); }
  assert.match(sync(op(1, {}, { room: room("2026-12-21", { only: false }), items: [visit()] }))[0], /미확인/);
  assert.deepEqual([sync(on(21, item({ type: "todo", due: "2026-12-29" }))), book.length], [[], 0]);
  // No end was said: a whole day with the start in words. The date passing changes nothing.
  sync(on(21, visit({ end: "" }))); assert.deepEqual([book[0].start, book[0].end, /시작 14:00, 끝나는 시각 미확인/.test(book[0].text), book[0].state], ["2026-12-29", "2026-12-29", true, "plan"]);
  // Every week the same title: another occasion, not a move.
  book.length = 0; sync(on(14, visit({ due: "2026-12-15" })), on(21, visit({ due: "2026-12-22" }))); assert.equal(ev().length, 2);
  // A person changed it, registered it first, or deleted it.
  book.length = 0; sync(on(21, visit()));
  const by = more => book.push({ id: `person-${book.length}`, event: book[0].event, act: "edit", base: 1, at: "2026-12-28T02:00:00Z", by: "팀원 A", via: "app", ...S.tidy(book[0]).fields, ...more });
  by({ place: "2층" }); assert.match(sync(on(21, visit()))[0], /^등록: .*사람이 고침/); assert.equal(book.length, 2);
  assert.match(sync(on(21, visit()), on(22, visit({ due: "2026-12-30", was: "2026-12-29" })))[0], /^확인 필요: .*새 기록이 다름/); assert.equal(book.length, 2);
  by({ act: "drop", base: 2 }); assert.match(sync(on(21, visit()))[0], /삭제함/); assert.equal(book.length, 3);
  book.length = 0; book.push({ id: "person-1", event: "person-event", act: "add", at: "2026-12-20T00:00:00Z", by: "팀원 B", via: "app", title: "업체 방문", kind: "work", start: "2026-12-29 14:00", end: "2026-12-29 15:00", who: "팀원 A", state: "plan" });
  assert.match(sync(on(21, visit()))[0], /이미 있음/); assert.equal(book.length, 1);
  // The record was corrected or taken out here: the calendar follows.
  book.length = 0; sync(on(21, visit()));
  const mend = body => fix(1, { item: { type: "next", title: "업체 방문" }, ...body });
  sync(on(21, visit()), mend({ set: { due: "2026-12-31" } })); assert.deepEqual(ev(), [["2026-12-31 14:00", "plan"]]);
  sync(on(21, visit()), mend({ drop: true })); assert.deepEqual(ev(), [["2026-12-31 14:00", "off"]]);
  assert.deepEqual(events().odd, []);
  for (const [f, why] of [["time", "25:00"], ["was", "어제"]]) assert.equal(only(on(21, visit({ [f]: why })))[f], "");
  assert.deepEqual(R.searchDays(run(on(21, visit(), item(), item({ type: "todo", title: "할 일" }), item({ type: "todo", title: "끝난 일", state: "done" }), item({ type: "todo", title: "생각만", state: "info" }))).days, { left: "yes" }).map(i => i.title), ["할 일", "업체 방문"]);

  // Search, topics, missed days.
  const { days } = run(op(1), op(2, { day: "2026-12-20" }, { items: [item({ type: "talk", title: "Pump 점검", topic: "설비", state: "done" })] }));
  const found = q => R.searchDays(days, q).map(i => `${i.day} ${i.title}`);
  assert.deepEqual([found({}), found({ words: "pump 가상" }), found({ topic: "시설" }), found({ state: "done", sure: "yes" }), found({ words: "없음" })], [["2026-12-21 가상 조치", "2026-12-20 Pump 점검"], ["2026-12-20 Pump 점검"], ["2026-12-21 가상 조치"], ["2026-12-20 Pump 점검"], []]);
  assert.deepEqual(R.topicsOf(days), ["설비", "시설"]);
  assert.deepEqual([R.missedDays(days, "2026-12-19", "2026-12-23"), R.missedDays(days, "", "2026-12-23")], [["2026-12-19", "2026-12-22"], []]);
  // Written as GPT writes it and read back.
  const back = R.recOps([Object.values(R.REC_COLUMNS), ["gpt-20261222-1", "2026-12-21", "매일 예약", "2026-12-22 07:00", op(1).body], []]);
  assert.deepEqual([back.length, back[0].how, back[0].at], [1, "daily", "2026-12-21T22:00:00.000Z"]);
  assert.deepEqual(R.recRow(back[0]).slice(0, 3), ["gpt-20261222-1", "2026-12-21", "매일 예약"]);
  assert.throws(() => R.recOps([["날짜"], ["x"]]), /열이 없습니다/);
  // The public example shows every kind of day, and is made up.
  const demo = (await import("../docs/workspace/recorddemo.js")).default, shown = R.replayDays(demo);
  assert.deepEqual([shown.odd, [...shown.days.values()].map(d => d.result), R.missedDays(shown.days, "2026-12-19", "2026-12-26")], [[], ["none", "ok", "ok", "fail", "part", "none"], ["2026-12-20"]]);
  assert.ok(shown.days.size && [...shown.days.values()].flatMap(R.itemsOf).every(i => /가상|지어낸/.test(i.from)));
  // Ten years, every day, twenty items.
  const years = Array.from({ length: 3650 }, (_, i) => { const at = new Date(Date.UTC(2016, 0, 2 + i)); return op(i, { day: new Date(at - 864e5).toISOString().slice(0, 10), at: at.toISOString() }, { items: Array.from({ length: 20 }, (_, n) => item({ title: `일 ${n} 번째 가상 조치` })) }); });
  const t = process.cpuUsage(); assert.equal(R.replayDays(years).days.size, 3650);
  const slow = process.cpuUsage(t).user / 1000; /* not the time spent waiting for other programs (#325) */ assert.ok(slow < 8000, `${slow} ms`); console.log(`3650 days, 73000 items: ${Math.round(slow)} ms`);

  // The server: the owner only, whatever was chosen when it was deployed.
  const w = world("work-records"), read = (who, stamp = "") => JSON.parse(w.as(who).recordRead(stamp)), save = (who, f) => JSON.parse(w.as(who).recordSave(JSON.stringify(f)));
  assert.throws(() => read(OWNER), /아직 준비되지/);
  w.as(OWNER).setup();
  assert.equal(w.as(OWNER).setup(), "이미 준비되어 있습니다.");
  assert.match(w.tabs["GPT 안내"].flat().join(""), /다시 읽어/);
  w.shared.add(OTHER); // even with the sheet
  for (const who of [OTHER, ""]) { assert.throws(() => read(who), /본인만/); assert.throws(() => save(who, { id: "app-fix-1" }), /본인만/); }
  assert.equal(w.tabs["기록"].length, 1);
  const manifest = JSON.parse(require("node:fs").readFileSync("prototypes/work-records/appsscript.json"));
  assert.deepEqual(manifest.webapp, { access: "MYSELF", executeAs: "USER_DEPLOYING" });
  // GPT adds a day, the page reads it, a correction is written once.
  w.tabs["기록"].push(["gpt-20261222-a", "2026-12-21", "매일 예약", "2026-12-22 07:00", op(1).body]);
  let all = read(OWNER);
  assert.equal(R.itemsOf(R.replayDays(all.ops, all.real).days.get("2026-12-21")).length, 1);
  assert.deepEqual(Object.keys(read(OWNER, all.stamp)), ["same", "now", "runs"]);
  assert.ok(!JSON.stringify(all).includes("@"));
  const key = [...R.replayDays(all.ops).days.get("2026-12-21").items.keys()][0], change = (n, more) => ({ id: `app-fix-${n}`, day: "2026-12-21", item: { key }, ...more });
  assert.equal(save(OWNER, change(1, { set: { state: "done", text: "=1+1" } })).ok, true);
  assert.equal(save(OWNER, change(1, { set: { state: "done", text: "=1+1" } })).ok, true);
  assert.equal(w.tabs["기록"].length, 3);
  assert.match(save(OWNER, change(2, { set: { text: "010-1234-5678" } })).why, /민감정보/);
  assert.equal(w.tabs["기록"].length, 3); // never written
  w.after = () => { throw new Error("Service unavailable"); };
  assert.equal(save(OWNER, change(3, { set: { topic: "문서" } })).ok, false);
  assert.equal(save(OWNER, change(3, { set: { topic: "문서" } })).ok, true);
  assert.equal(w.tabs["기록"].length, 4);
  w.locked = true; assert.match(save(OWNER, change(4, { drop: true })).why, /다른 저장/); w.locked = false;
  // The private settings: the name, and real records only after the owner says so.
  w.tabs["기록"].push(["gpt-20261223-a", "2026-12-22", "날짜 입력", "2026-12-23 07:00", op(1, { day: "2026-12-22" }, { synthetic: false }).body]);
  all = read(OWNER);
  assert.deepEqual([all.name, all.real, R.replayDays(all.ops, all.real).odd.length], ["개인 업무자료", false, 1]);
  w.tabs["설정"][1][1] = "내 업무 수첩"; w.tabs["설정"][2][1] = "예"; w.tabs["설정"][3][1] = "2026-12-20";
  all = read(OWNER);
  assert.deepEqual([all.name, all.real, all.since, R.replayDays(all.ops, all.real).odd.length], ["내 업무 수첩", true, "2026-12-20", 0]);
  assert.match(w.as(OWNER).doGet({ parameter: { d: "2026-12-21" } }).html, /const START = "2026-12-21"/);
  assert.match(w.as(OWNER).doGet({ parameter: { d: '";alert(1)//' } }).html, /const START = ""/);
  // Settled schedules reach the shared sheet, also with nobody at the page, and only once.
  assert.deepEqual(w.triggers, [10]);
  w.tabs["설정"][2][1] = "아니오"; w.tabs["기록"].push(["gpt-20261222-v", "2026-12-21", "매일 예약", "2026-12-22 08:00", on(21, visit()).body]);
  const mark = () => Object.values(read(OWNER).plan.marks)[0];
  assert.equal(mark()[0], "대기"); // no address, nothing is sent
  const shared = w.other["SHARED-SCHEDULE-SYNTHETIC"] = { shared: new Set(), tabs: { "기록": [Object.values(S.PLAN_COLUMNS)], "팀원": [["계정", "이름", "역할"]] } };
  w.tabs["설정"][4][1] = "https://example.com/d/SHARED-SCHEDULE-SYNTHETIC/edit";
  assert.deepEqual([mark()[0], /연결하지 못했습니다/.test(read(OWNER).plan.why)], ["대기", true]);
  shared.shared.add(OWNER); assert.match(read(OWNER).plan.why, /본인이 없어/);
  shared.tabs["팀원"].push([OWNER, "팀원 A", "관리자"]);
  w.as(OWNER).sync();
  assert.equal(shared.tabs["기록"].length, 2);
  assert.deepEqual([mark()[0], read(OWNER).plan.why, shared.tabs["기록"].length], ["등록", "", 2]);
  assert.ok(!/SHARED|@/.test(JSON.stringify(read(OWNER)).replace(/"stamp":"[^"]*"/, "")));
  w.tabs["기록"].push(["gpt-20261223-v", "2026-12-22", "매일 예약", "2026-12-23 08:00", on(22, visit({ due: "2026-12-30", was: "2026-12-29" })).body]);
  w.after = () => { throw new Error("Service unavailable"); }; // written, but the answer is lost
  assert.equal(read(OWNER).plan.why, ""); // read back at once, and not written again
  assert.deepEqual([mark()[0], shared.tabs["기록"].length, S.replay(S.opsOf(shared.tabs["기록"])).odd], ["등록", 3, []]);
  assert.deepEqual([...S.replay(S.opsOf(shared.tabs["기록"])).events.values()].map(e => [e.start, e.rev]), [["2026-12-30 14:00", 2]]);
  assert.match(w.as(OWNER).doGet({ parameter: { d: "todo" } }).html, /const START = "todo"/);
  assert.doesNotMatch(w.as(OTHER).doGet().html, /SYNTHETIC|가상 조치|@example/);
  w.shared.delete(OWNER);
  assert.throws(() => read(OWNER), /접근할 수 없습니다/);
  // What GPT is shown as an example fits the rules.
  const manual = require("node:fs").readFileSync("prototypes/work-records/manual.txt", "utf8"), sample = JSON.parse(/^6\. (\{.*\})$/m.exec(manual)[1]);
  const told = R.replayDays([{ id: "manual-1", day: "2026-12-21", how: "manual", at: "2026-12-21T22:00:00Z", body: JSON.stringify(sample) }], true);
  assert.deepEqual([told.odd, told.days.get("2026-12-21").result, R.itemsOf(told.days.get("2026-12-21")).map(i => i.sure)], [[], "part", ["yes", "yes"]]);
  assert.match(manual, /^17\. .*채팅에서 저장/m);
  // A row as GPT writes it inside the chat goes from the sheet to the shared calendar, without any proof of the chat.
  w.shared.add(OWNER);
  const { room: _, ...said } = JSON.parse(on(21, visit({ title: "가상 전등 점검", due: "2026-12-31" })).body);
  w.tabs["기록"].push(["gpt-20261221-here", "2026-12-21", "채팅에서 저장", "2026-12-21 18:00", JSON.stringify(said)]);
  w.as(OWNER).sync();
  assert.ok([...S.replay(S.opsOf(shared.tabs["기록"])).events.values()].some(e => e.title === "가상 전등 점검" && e.start === "2026-12-31 14:00"));
  // Two rows that ChatGPT really wrote to a real private sheet on 2026-12-28, from made-up words (Q-302-1): to the calendar and the tasks, once.
  const real = require("../prototypes/work-records/synthetic/gpt-rows.json");
  for (const again of [1, 2]) {
    w.tabs["기록"].push(...real); w.as(OWNER).sync();
    const found = [...S.replay(S.opsOf(shared.tabs["기록"])).events.values()].filter(e => e.title === "가상 전기업체 점검 방문");
    assert.deepEqual(found.map(e => [e.start, e.end, e.state]), [["2026-12-29 14:00", "2026-12-29 15:00", "plan"]], `pass ${again}`);
  }
  const wrote = R.replayDays(R.recOps([Object.values(R.REC_COLUMNS), ...real])), theirs = wrote.days.get("2026-12-28");
  assert.deepEqual([wrote.odd, theirs.result, theirs.calls, theirs.runs[0].excluded.personal, R.searchDays(wrote.days, { left: "1" }).map(i => i.type).sort()], [[], "ok", "ok", 1, ["next", "todo"]]);
  // The step the user did for #342, with the made-up rows that GPT wrote to the two real sheets on 2026-12-29:
  // only the address is missing, and the schedule GPT put on the calendar by hand must not pass for the one that came by itself.
  const own = "[합성] 가상 회의실 조명 점검", auto = "[합성] 가상 조명 점검 방문";
  const joined = world("work-records"), before = "GPT 글", id = "SYNTHETIC-shared-schedule-0342";
  joined.as(OWNER).setup();
  const cell = joined.tabs["설정"].findIndex(r => r[0] === "공동 일정 시트 주소");
  assert.deepEqual([joined.tabs["설정"][cell][1], joined.tabs["설정"][2][1]], ["", "아니오"]);
  joined.tabs["기록"].push(["gpt-20261229-342", "2026-12-29", "채팅에서 저장", "2026-12-29 15:05", JSON.stringify({ synthetic: true, result: "ok", summary: "", scope: reach({ chats: "part", web: "none" }), excluded: { personal: 0, sensitive: 0 },
    items: [item({ title: own, state: "done" }), item({ type: "next", title: auto, state: "plan", due: "2026-12-30", time: "14:00", end: "15:00", place: "가상 건물" })] })]);
  const hand = ["gpt-20261229-342-cal", "gpt-20261229-342-event", "등록", "2026-12-29 16:10", "관리자", before, "", own, "점검", "2026-12-30 14:00", "2026-12-30 15:00", "가상 담당", "가상 회의실", "", "예정", ""];
  const cal = joined.other[id] = { shared: new Set([OWNER]), tabs: { "기록": [Object.values(S.PLAN_COLUMNS), hand], "팀원": [["계정", "이름", "역할"], [OWNER, "관리자", "관리자"]] } };
  const seen = () => { const { plan } = JSON.parse(joined.as(OWNER).recordRead("")); return [Object.values(plan.marks).map(m => m[0]).join(), plan.why]; };
  for (const wrong of ["", "AB 공동 일정 (비공개)"]) { // empty, or turned into a file chip by Google: nothing moves and nothing else is said
    joined.tabs["설정"][cell][1] = wrong; joined.as(OWNER).sync();
    assert.deepEqual([seen(), cal.tabs["기록"].length], [["대기", ""], 2]);
  }
  joined.tabs["설정"][cell][1] = "https://script.google.com/macros/s/SYNTHETIC-app-address-000342/exec"; // the address of the app, not of the sheet
  assert.match(seen()[1], /연결하지 못했습니다/);
  for (const tail of ["/edit?gid=0#gid=0", "/edit?usp=drivesdk&ouid=100000000000000000000"]) {
    joined.tabs["설정"][cell][1] = `https://docs.google.com/spreadsheets/u/0/d/${id}${tail}`; joined.as(OWNER).sync(); joined.as(OWNER).sync();
    const rows = cal.tabs["기록"].slice(1);
    assert.deepEqual([rows.map(r => [r[7], r[5]]), rows[0], seen()], [[[own, before], [auto, "업무자료"]], hand, ["등록", ""]]);
  }
  // As on 2026-12-30 (#349): the address is there, but real records were allowed too. Then the made-up schedule never comes, however
  // long one waits and also when the page is opened, and that is not a broken timer. A record that is not made up does go over.
  cal.tabs["기록"].splice(2); joined.tabs["설정"][2][1] = "예";
  for (const wait of [1, 2, 3]) joined.as(OWNER).sync();
  assert.deepEqual([cal.tabs["기록"].slice(1), seen()], [[hand], ["", ""]]);
  const made = joined.tabs["기록"].at(-1), plain = JSON.parse(made[4]), other = "가상 배관 점검 방문";
  joined.tabs["기록"].push(["gpt-20261229-349", ...made.slice(1, 4), JSON.stringify({ ...plain, synthetic: false, items: [{ ...plain.items[1], title: other }] })]);
  joined.as(OWNER).sync();
  assert.deepEqual(cal.tabs["기록"].slice(2).map(r => [r[7], r[5]]), [[other, "업무자료"]]);
  // Only with the setting back does the waiting made-up record go over by itself, once.
  joined.tabs["기록"].pop(); cal.tabs["기록"].splice(2); joined.tabs["설정"][2][1] = "아니오";
  joined.as(OWNER).sync(); joined.as(OWNER).sync();
  assert.deepEqual(cal.tabs["기록"].slice(2).map(r => [r[7], r[5]]), [[auto, "업무자료"]]);

  // #373: one matter told on several days is one task, and only when it is surely the same.
  const todo = more => item({ type: "todo", title: "가상 견적 확인", state: "plan", ...more }), left = (...ops) => R.searchDays(run(...ops).days, { left: "yes" }).map(i => `${i.day.slice(8)} ${i.due.slice(8)}`);
  for (const [why, want, ...ops] of [
    ["told twice", ["22 "], on(21, todo()), on(22, todo())],
    ["done later", [], on(21, todo()), on(22, todo({ state: "done" }))],
    ["done later without its date", [], on(21, todo({ due: "2026-12-29" })), on(22, todo({ state: "done" }))],
    ["a guess closes nothing", ["22 ", "21 "], on(21, todo()), on(22, todo({ state: "done", sure: "no" }))],
    ["the date is kept", ["21 29"], on(21, todo({ due: "2026-12-29" })), on(22, todo())],
    ["another date, another task", ["22 30", "21 29"], on(21, todo({ due: "2026-12-29" })), on(22, todo({ due: "2026-12-30" }))],
    ["done, but which of the two", ["22 30", "21 29"], on(21, todo({ due: "2026-12-29" })), on(22, todo({ due: "2026-12-30" })), on(23, todo({ state: "done" }))],
    ["another topic", ["22 ", "21 "], on(21, todo()), on(22, todo({ topic: "문서" }))],
    ["asked again after it was done", ["22 "], on(21, todo({ state: "done" })), on(22, todo())],
    ["a schedule told twice, then moved", ["23 30"], on(21, visit()), on(22, visit()), on(23, visit({ due: "2026-12-30", was: "2026-12-29" }))],
    ["a schedule called off", [], on(21, visit()), on(22, visit({ state: "off", due: "" }))],
    ["a remark", ["21 "], on(21, todo()), on(22, todo({ state: "info" }))],
  ]) assert.deepEqual(left(...ops), want, why);
  assert.deepEqual(R.looseDays(run(op(1), here(2, [item()], { day: "2026-12-20", at: "2026-12-20T09:00:00Z" }), op(3, { day: "2026-12-19", at: "2026-12-20T01:00:00Z" }, { result: "fail", items: [] })).days, "2026-12-22"), ["2026-12-19", "2026-12-20"]);

  // #373: who started a run, how it ended, and that it can be seen without a word of the work. One made-up day from the sheet to both screens.
  const t0 = world("work-records"), plan0 = { shared: new Set([OWNER]), tabs: { "기록": [Object.values(S.PLAN_COLUMNS)], "팀원": [["계정", "이름", "역할"], [OWNER, "관리자", "관리자"]] } };
  t0.as(OWNER).setup(); t0.other["SYNTHETIC-shared-schedule-0373"] = plan0;
  const timer = () => t0.as(OWNER).sync({ triggerUid: "1" }), open0 = () => JSON.parse(t0.as(OWNER).recordRead("")), line = name => { const [head, ...rest] = t0.tabs["실행 확인"], r = rest.find(x => x[0] === name); return Object.fromEntries(head.map((h, i) => [h, r[i]])); };
  const AUTO = "자동 (10분마다)", PAGE_ = "앱 화면 확인", set0 = (k, v) => { t0.tabs["설정"].find(r => r[0] === k)[1] = v; }, put = (id, d, ...items) => { const o = on(d, ...items); t0.tabs["기록"].push([id, o.day, "채팅에서 저장", `${o.day} 18:00`, JSON.stringify({ ...JSON.parse(o.body), room: undefined })]); };
  const calendar = () => { const { events: e, odd } = S.replay(S.opsOf(plan0.tabs["기록"])); assert.deepEqual(odd, []); return [...e.values()].map(x => `${x.title} ${x.start} ${x.state}`); };
  const tasks = () => { const a = open0(); return R.searchDays(R.replayDays(a.ops, a.real).days, { left: "yes" }).map(i => `${i.type} ${i.title}`).sort(); };
  timer(); assert.deepEqual([line(AUTO)["결과"], line(AUTO)["마지막 정상 실행"], line(PAGE_)["마지막 실행"]], ["공동 일정 주소 없음", "", "기록 없음"]);
  set0("공동 일정 시트 주소", "SYNTHETIC-shared-schedule-0373");
  timer(); assert.equal(line(AUTO)["결과"], "등록할 일정 없음");
  // The sheet cannot be reached: Google's list says failed, and so does the table, though nobody opened the page.
  put("gpt-373-a", 21, visit({ title: "가상 승강기 점검" }), todo({ title: "가상 부품 주문" }));
  plan0.shared.delete(OWNER);
  for (const n of [1, 2]) { assert.throws(timer, /실패: 공동 일정 연결/); assert.equal(line(AUTO)["연속 실패"], String(n)); }
  assert.deepEqual([calendar(), line(AUTO)["마지막 등록"]], [[], ""]);
  assert.match(P.runLine(open0().runs, Date.now()).text, /실패: 공동 일정 연결 \(2번 연속\)/);
  plan0.shared.add(OWNER);
  // Written but the answer was lost; then it is tried again and again: once in the calendar and once in the tasks.
  t0.after = () => { throw new Error("Service unavailable"); };
  timer(); const first = line(AUTO); assert.deepEqual([first["결과"], first["새로 등록·변경"], first["연속 실패"], first["그때 등록한 수"]], ["등록함", "1", "0", "1"]);
  for (const _ of [1, 2, 3]) timer();
  assert.deepEqual([line(AUTO)["결과"], line(AUTO)["이미 반영"], line(AUTO)["그때 등록한 수"], plan0.tabs["기록"].length], ["바뀐 것 없음", "1", "1", 2]);
  assert.deepEqual([calendar(), tasks()], [["가상 승강기 점검 2026-12-29 14:00 plan"], ["next 가상 승강기 점검", "todo 가상 부품 주문"]]);
  plan0.tabs["기록"].push([...plan0.tabs["기록"][1]]); timer(); // the lost one arrived after all: the same row twice is one schedule
  assert.deepEqual([calendar().length, line(AUTO)["결과"]], [1, "바뀐 것 없음"]);
  // Moved, and the task done, on another day: the calendar changes in place and the task is gone from the list.
  put("gpt-373-b", 22, visit({ title: "가상 승강기 점검", due: "2026-12-30", was: "2026-12-29" }), todo({ title: "가상 부품 주문", state: "done" }));
  timer(); timer(); assert.deepEqual([calendar(), tasks()], [["가상 승강기 점검 2026-12-30 14:00 plan"], ["next 가상 승강기 점검"]]);
  // What comes over because the page was opened is told apart from the timer's work.
  put("gpt-373-c", 23, visit({ title: "가상 소방 점검", due: "2026-12-31" })); const autoAt = line(AUTO)["마지막 등록"];
  open0(); assert.deepEqual([line(PAGE_)["결과"], line(PAGE_)["그때 등록한 수"], line(AUTO)["마지막 등록"]], ["등록함", "1", autoAt]);
  t0.as(OWNER).sync(); assert.equal(line("편집기에서 직접 실행")["결과"], "바뀐 것 없음"); // pressed by hand in the editor: not the timer
  t0.locked = true; timer(); t0.locked = false; assert.match(line(AUTO)["결과"], /^건너뜀/);
  // Real records allowed: the made-up ones are passed over, and the table says so instead of looking broken (#349).
  set0("실제 자료 허용", "예"); timer(); assert.deepEqual([line(AUTO)["결과"], line(AUTO)["건너뛴 시험 기록"], line(AUTO)["새로 등록·변경"]], ["등록할 일정 없음", "3", "0"]);
  set0("실제 자료 허용", "아니오");
  // Only words of the program, times and numbers. An open page that asks every minute does not write every minute.
  assert.doesNotMatch(JSON.stringify([t0.tabs["실행 확인"], open0().runs]), /가상|점검|SYNTHETIC|@|2026-12-(29|30)/);
  open0(); const kept0 = t0.props.run_open; open0(); assert.equal(t0.props.run_open, kept0);
  // The table cannot be written: the work is done all the same.
  const batch = t0.tabs["실행 확인"]; delete t0.tabs["실행 확인"]; timer(); assert.equal(t0.tabs["실행 확인"].length, batch.length, "made again");
  t0.shared.delete(OWNER); assert.throws(timer, /접근할 수 없습니다/); t0.shared.add(OWNER);
  assert.equal(JSON.parse(t0.props.run_timer).end, "read");
  assert.match(P.runLine({}, Date.now()).text, /증거가 아닙니다/); assert.equal(P.runLine({ timer: { at: "2026-12-21T00:00:00Z", end: "same" } }, Date.parse("2026-12-21T01:00:00Z")).bad, true);
  assert.equal(P.runLine({ timer: { at: "2026-12-21T00:00:00Z", end: "same" } }, Date.parse("2026-12-21T00:09:00Z")).bad, false);
  {
  // By subject (#397): the same items, each once, and nothing that is not in them.
  const demo = (await import("../docs/workspace/recorddemo.js")).default, sameItems = days => {
    const ms = R.mattersOf(days), mine = ms.flatMap(m => m.items), byDay = R.searchDays(days, {});
    assert.equal(mine.length, byDay.length); assert.deepEqual(new Set(mine), new Set(byDay));
    assert.deepEqual(new Set(ms.flatMap(m => m.left)), new Set(R.searchDays(days, { left: "yes" })));
    for (const words of ["방문", "가상 세면대", "없는 낱말"]) assert.ok(R.searchDays(days, { words }).every(x => R.searchMatters(days, ms, words).some(m => m.items.includes(x))));
    assert.deepEqual(R.searchMatters(days, ms, "없는 낱말"), []);
    return ms;
  };
  const seen0 = sameItems(R.replayDays(demo).days), visit0 = seen0.find(m => m.title === "수리 업체 방문");
  assert.deepEqual([visit0.items.map(x => x.day), visit0.left.map(x => x.due), visit0.state], [["2026-12-21", "2026-12-22"], ["2026-12-30"], "plan"]);
  assert.deepEqual(R.mattersOf(new Map()), []);
  let turn = 0; const kindsOf = Object.keys(R.REC_TYPES);
  const on = (d, ...items) => ({ id: `view-${String(++turn).padStart(4, "0")}`, day: `2026-12-${d}`, how: "chat", at: `2026-12-${d}T12:00:00Z`, body: JSON.stringify({ synthetic: true, result: "ok", summary: "", scope: reach(), excluded: {}, items: items.map(i => ({ type: "action", topic: "가상 시설", text: "", state: "doing", sure: "yes", from: "합성", due: "", ...i })) }) });
  const views = (...ops) => sameItems(R.replayDays(ops).days), short = ms => ms.map(m => [m.title, m.items.length, m.state]);
  // Another spacing or mark is the same matter; a title that is only alike, or another topic, is not, and is pointed out.
  const four = views(on(10, { title: "가상 펌프 교체" }), on(11, { title: "가상펌프 교체.", topic: "가상시설", state: "done" }), on(12, { title: "가상 펌프 교체 견적" }), on(13, { title: "가상 펌프 교체", topic: "가상 구매" }));
  assert.deepEqual(short(four), [["가상 펌프 교체", 1, "doing"], ["가상 펌프 교체 견적", 1, "doing"], ["가상펌프 교체.", 2, "done"]]);
  assert.deepEqual(R.alike(four, four[2]).map(m => m.title), ["가상 펌프 교체", "가상 펌프 교체 견적"]);
  // "|" stays in a title, so it cannot be what holds a topic and a title apart (GPT's check of #399). Through the sheet, as GPT writes it.
  const through = (...ops) => sameItems(R.replayDays(R.recOps([Object.values(R.REC_COLUMNS), ...ops.map(R.recRow)])).days);
  for (const bar of ["|", "｜"]) {
    const two = through(on(10, { topic: `문서${bar}분류`, title: "추가", type: "todo", state: "plan" }), on(11, { topic: "문서", title: `분류${bar}추가`, type: "todo", state: "done" }));
    assert.deepEqual(two.map(m => [m.topic, m.title, m.items.length, m.left.length]), [["문서", `분류${bar}추가`, 1, 0], [`문서${bar}분류`, "추가", 1, 1]]);
    assert.deepEqual(two.map(m => R.alike(two, m)), [[], []]);
  }
  assert.equal(R.laterOf(R.replayDays([on(10, { type: "todo", title: "가|나", topic: "다", state: "plan" }), on(11, { type: "todo", title: "가", topic: "나|다", state: "done" })]).days).size, 0);
  // A guess does not finish what was confirmed, and a task that is open keeps the matter open.
  assert.deepEqual(short(views(on(10, { title: "가상 배선" }), on(11, { title: "가상 배선", state: "done", sure: "no" }))), [["가상 배선", 2, "doing"]]);
  assert.deepEqual(short(views(on(10, { title: "가상 배선", state: "done", sure: "no" }))), [["가상 배선", 1, "ask"]]);
  assert.deepEqual(short(views(on(10, { title: "가상 배선", type: "todo", state: "plan" }), on(11, { title: "가상 배선", state: "done" }))), [["가상 배선", 2, "plan"]]);
  assert.deepEqual(short(views(on(10, { title: "가상 배선", type: "todo", state: "plan" }), on(11, { title: "가상 배선", type: "todo", state: "done" }))), [["가상 배선", 2, "done"]]);
  // What GPT wrote about the calls of a day is shown, once, and never with a private number.
  const gpt = require("../prototypes/work-records/synthetic/gpt-rows.json"), calls = gpt.find(r => r[2] === "통화 요약"), told = (...rows) => R.replayDays(R.recOps([Object.values(R.REC_COLUMNS), ...rows])).days.get("2026-12-28").told.map(t => t.text);
  assert.deepEqual(told(...gpt), ["가상 전기업체가 견적을 보내기로 함."]);
  assert.deepEqual(told(...gpt, [...calls.slice(0, 1).map(id => `${id}-2`), ...calls.slice(1)]), ["가상 전기업체가 견적을 보내기로 함."]);
  assert.deepEqual(told([...calls.slice(0, 4), calls[4].replace("견적을 보내기로 함", "010-1234-5678로 연락")]), []);
  const many = new Map(); for (let i = 0; i < 3650; i++) { const d = new Date(Date.UTC(2017, 0, 1 + i)).toISOString().slice(0, 10); many.set(d, { day: d, items: new Map(Array.from({ length: 20 }, (_, n) => [n, { type: kindsOf[n % 6], title: `가상 일 ${i % 400} ${n}`, topic: `가상 ${n % 8}`, text: "", from: "", state: "plan", sure: "yes", due: "", day: d, history: [], notes: [] }])) }); }
  const began = Date.now(), lots = R.mattersOf(many); assert.ok(lots.length >= 8000); console.log(`by subject, 73000 items: ${Date.now() - began} ms`); assert.ok(Date.now() - began < 5000);
  }
  console.log("work records checks passed");
})().catch(error => { console.error(error); process.exitCode = 1; });
