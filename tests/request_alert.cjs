// Scenarios with made-up requests. Run by tests/test_request_alert.py.
const assert = require("node:assert"), test = require("node:test"), { world } = require("./request_alert_world.cjs");
const HEAD = ["연번", "접수번호", "요청일", "요청부서", "요청자", "요청 내용", "위치", "긴급도", "처리상태"];
const row = (n, title, more = {}) => [String(n), more.key ?? `R-${n}`, more.date ?? "2026-03-02", more.dept ?? "부서 가", more.who ?? "직원 A", title, more.place ?? "1층", more.urgent ?? "", more.done ?? ""];
const kinds = list => list.map(p => p.k);
/** Monday 10:00 in Korea, three old requests, one phone. */
function ready(values = [["업무 협조 요청"], [...HEAD], row(1, "전구 교체"), row(2, "의자 수리"), row(3, "문 손잡이 고장")], at = "2026-03-02T01:00:00Z") {
  const w = world(at);
  w.values = values;
  w.run("doGet", {});
  w.run("register", w.device());
  const found = w.run("inspect", "https://docs.google.com/spreadsheets/d/1234567890abcdefghijklmn/edit#gid=7");
  w.found = found;
  w.count = w.run("start", { sheet: found.sheet, gid: found.gid, row: found.row, cols: found.cols });
  w.run("setPolicy", { ...w.run("view").policy, daily: false });
  return w;
}
const unread = w => w.run("view").list.filter(x => x.state === "new");

test("the columns are found and the old requests stay quiet", () => {
  const w = ready();
  assert.equal(w.found.row, 1);
  assert.deepEqual(w.found.cols, { key: "접수번호", title: "요청 내용", dept: "요청부서", person: "요청자", date: "요청일", place: "위치", urgent: "긴급도", status: "처리상태" });
  assert.equal(w.count, 3);
  assert.deepEqual(w.pass(30), []);
  assert.deepEqual(w.triggers.map(t => [t.name, t.n]), [["news", 5], ["tick", 1]]);
});

test("a new request alerts within a minute and says nothing about its contents", () => {
  const w = ready();
  w.values.push(row(4, "비공개 문구 누수"));
  const [p, ...rest] = w.pass(1);
  assert.deepEqual(rest, []);
  assert.deepEqual([p.k, p.r, p.u], ["new", unread(w)[0].id, "https://script.google.com/macros/s/TEST_id-1/exec"]);
  assert.deepEqual([p.headers.Urgency, p.headers.TTL, p.headers.Topic, p.claim.aud], ["high", "86400", p.r, "https://fcm.googleapis.com"]);
  assert.ok(p.claim.exp * 1000 - w.now <= 86400000);
  assert.doesNotMatch(JSON.stringify([p, w.props]), /누수|직원|부서 가|example\.com/);
});

test("reminders repeat up to the limit and stop once the request is read", () => {
  const w = ready();
  w.values.push(row(4, "누수"), row(5, "간판 고장"));
  assert.deepEqual(kinds(w.pass(1)), ["new", "new"]);
  assert.deepEqual(w.pass(9), []);
  assert.deepEqual(w.pass(1).map(p => [p.k, p.c]), [["again", 2], ["again", 2]]);
  const [a, b] = unread(w);
  w.run("see", a.id);
  assert.deepEqual(w.pass(120).map(p => p.r), Array(4).fill(b.id)); // six in all
  assert.deepEqual(w.run("view").list.filter(x => !x.old).map(x => x.state).sort(), ["new", "seen"]);
  w.run("finish", a.id, true);
  assert.equal(w.run("view").list.find(x => x.id === a.id).state, "done");
  w.run("finish", a.id, false);
  assert.equal(w.run("view").list.find(x => x.id === a.id).state, "seen");
});

test("sorting, inserting and renumbering are not new requests", () => {
  const w = ready();
  w.values = [...w.values.slice(0, 2), ...w.values.slice(2).reverse()];
  assert.deepEqual(w.pass(1), []);
  w.values.splice(2, 0, row(9, "맨 위에 넣은 요청"));
  const [p, ...rest] = w.pass(1);
  assert.equal(rest.length, 0);
  assert.equal(unread(w)[0].cells[1], "맨 위에 넣은 요청");
  assert.equal(p.r, unread(w)[0].id);
  // Even when the running number was chosen as the key, the inserted row is the one reported.
  const v = world("2026-03-02T01:00:00Z");
  v.values = [HEAD, row(1, "가"), row(2, "나"), row(3, "다")];
  v.run("register", v.device());
  v.run("start", { sheet: "s", gid: 7, row: 0, cols: { key: "연번", title: "요청 내용", dept: "요청부서" } });
  v.values = [HEAD, row(1, "새것"), row(2, "가"), row(3, "나"), row(4, "다")];
  v.pass(1);
  assert.deepEqual(unread(v).map(x => x.cells[1]), ["새것"]);
});

test("an edit keeps the request, a deletion ends it, and cut and paste restores it", () => {
  const w = ready();
  w.values.push(row(4, "누수"));
  w.pass(1);
  const id = unread(w)[0].id;
  w.values[5] = row(4, "누수 (2층 화장실)", { place: "2층" });
  assert.deepEqual(w.pass(1), []);
  assert.deepEqual([unread(w)[0].id, !!unread(w)[0].edited], [id, true]);
  const cut = w.values.pop();
  assert.deepEqual(w.pass(20), []); // no reminders for something that is gone
  w.values.splice(3, 0, cut);
  assert.deepEqual(w.pass(1).map(p => p.r), [id]);
  w.run("see", id);
  w.values.splice(3, 1);
  w.pass(5);
  w.values.push(cut);
  assert.deepEqual(w.pass(5), []);
});

test("without a request number, an edited row is not new and a filled empty row is (#261)", () => {
  const w = world("2026-03-02T01:00:00Z");
  w.values = [["요청부서", "요청일", "요청 내용", "위치"], ["가", "3/2", "전구 교체", "1층"], ["나", "3/2", "의자", "2층"]];
  w.run("register", w.device());
  const f = w.run("inspect", "https://docs.google.com/spreadsheets/d/1234567890abcdefghijklmn/edit");
  w.run("setPolicy", { ...w.run("view").policy, daily: false });
  w.run("start", f);
  w.values[1] = ["가", "3/2", "전구 교체", "1층 복도"];
  assert.deepEqual(w.pass(1), []);
  w.values[1] = ["가", "3/2", "누수", "1층 복도"];
  assert.deepEqual(w.pass(1), []);
  w.values[2] = ["나", "3/3", "의자", "2층"];
  assert.deepEqual(w.pass(1), []);
  w.values.push(["나", "3/3", "의자", "2층"]); // the same words twice are two requests
  assert.deepEqual(kinds(w.pass(1)), ["new"]);
});

test("a row being typed waits for its title", () => {
  const w = ready();
  w.values.push(["4", "R-4", "2026-03-02", "부서 나"]);
  assert.deepEqual(w.pass(3), []);
  w.values[5] = row(4, "누수", { dept: "부서 나" });
  assert.deepEqual(kinds(w.pass(1)), ["new"]);
});

test("finished rows are quiet; 미완료 is not finished", () => {
  const w = ready();
  w.values.push(row(4, "이미 끝남", { done: "완료" }), row(5, "남음", { done: "미완료" }));
  assert.equal(w.pass(1).length, 1);
  w.values[6][8] = "처리 완료";
  assert.deepEqual(w.pass(60), []);
  assert.deepEqual(unread(w), []);
});

test("outside working hours normal requests wait and urgent ones do not", () => {
  const w = ready(undefined, "2026-03-06T08:20:00Z"); // Friday 17:20
  w.pass(12);
  w.values.push(row(4, "보통"));
  assert.deepEqual(w.pass(60), []);
  w.values.push(row(5, "정전", { urgent: "매우 긴급" }));
  const night = w.pass(60);
  assert.deepEqual([...new Set(kinds(night))], ["urgent"]);
  assert.equal(night.length, 10);
  assert.ok(night[0].at - Date.parse("2026-03-06T09:32:00Z") <= 5 * 60000);
  w.now = Date.parse("2026-03-08T23:20:00Z"); // Monday 08:20
  const morning = w.pass(15);
  assert.deepEqual(kinds(morning), ["new"]);
  assert.equal(new Date(morning[0].at).toISOString(), "2026-03-08T23:30:00.000Z");
});

test("many at once become one alert", () => {
  const w = ready();
  for (let i = 4; i < 12; i++) w.values.push(row(i, `요청 ${i}`));
  assert.deepEqual(w.pass(1).map(p => [p.k, p.n, p.r]), [["new", 8, undefined]]);
  assert.deepEqual(w.pass(9), []);
});

test("a failed delivery is tried again; an expired phone falls back to mail", () => {
  const w = ready();
  w.code = 503;
  w.values.push(row(4, "비공개 문구 누수"));
  w.pass(1);
  assert.equal(w.mails.length, 1); // no phone took it, so it goes out by mail at once
  assert.doesNotMatch(JSON.stringify(w.mails), /누수/);
  w.code = 201;
  assert.deepEqual(kinds(w.pass(10)), ["again"]);
  w.code = "down";
  w.pass(20);
  w.code = 201;
  assert.deepEqual(kinds(w.pass(1)), ["again"]);
  assert.equal(w.run("view").health.fails, 0);
  w.code = 410;
  w.pass(12);
  assert.deepEqual(w.run("view").devices, []);
  assert.match(w.run("view").trouble.text, /만료/);
  w.values.push(row(5, "다음 요청"));
  w.pass(1);
  assert.deepEqual(w.mails.map(m => m.subject.slice(15)), ["새 업무 요청이 있습니다", "업무 요청 확인이 멈췄습니다", "새 업무 요청이 있습니다"]);
});

test("one dead phone does not stop the other", () => {
  const w = ready();
  w.run("register", w.device("two"));
  w.code = url => (url.endsWith("one") ? 410 : 201);
  w.values.push(row(4, "누수"));
  w.pass(1);
  assert.equal(w.run("view").devices.length, 1);
  assert.equal(w.mails.length, 0);
});

test("trouble with the sheet is reported once and loses nothing", () => {
  const w = ready(), ok = w.run("view").health.ok;
  w.broken = "권한이 없습니다";
  w.values.push(row(4, "누수"));
  assert.deepEqual(kinds(w.pass(60)), ["stop"]);
  assert.deepEqual([w.run("view").health.error, w.run("view").health.ok], ["권한이 없습니다", ok]);
  w.broken = null;
  assert.deepEqual(kinds(w.pass(1)), ["new"]);
  w.values[1][5] = "바뀐 제목";
  w.pass(1);
  assert.match(w.run("view").health.error, /양식이 바뀌었습니다/);
});

test("lost records are an error, not a silent new start", () => {
  const w = ready();
  delete w.props.items;
  w.values.push(row(4, "누수"));
  w.pass(1);
  assert.match(w.run("view").health.error, /저장된 기록이 없습니다/);
});

test("a run that dies after sending repeats the alert and does not lose it", () => {
  const w = ready();
  w.values.push(row(4, "누수"));
  w.code_("var realSent = sent; sent = () => { throw new Error('killed'); };");
  assert.equal(w.pass(1).length, 1);
  w.code_("sent = realSent;");
  const again = w.pass(1);
  assert.deepEqual([again.length, again[0].r], [1, unread(w)[0].id]);
});

test("pausing keeps what is unread and what came meanwhile", () => {
  const w = ready();
  w.values.push(row(4, "누수"));
  w.pass(1);
  w.run("stop");
  w.values.push(row(5, "간판"));
  w.pass(30);
  w.run("start", { ...w.found });
  w.pass(1);
  assert.deepEqual(unread(w).map(x => x.cells[1]), ["누수", "간판"]);
  w.run("start", { ...w.found, cols: { title: "요청 내용" } }); // other columns: the unread ones stay unread
  assert.deepEqual(unread(w).map(x => x.cells[1]), ["누수", "간판"]);
});

test("the morning message, a new tab, and a renamed tab", () => {
  const w = ready(undefined, "2026-03-02T23:20:00Z");
  w.run("setPolicy", { ...w.run("view").policy, daily: true });
  assert.deepEqual(w.pass(60).map(p => [p.k, p.headers.Urgency]), [["day", "normal"]]);
  w.tabs.push({ sheetId: 8, title: "4월", gridProperties: {} });
  assert.deepEqual(kinds(w.pass(30)), ["tab"]);
});

test("only a real push address and key are registered", () => {
  const w = ready(), bad = change => Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(w.device(), "base64url")), ...change })).toString("base64url");
  assert.throws(() => w.run("register", bad({ endpoint: "https://example.com/x" })), /올바르지/);
  assert.throws(() => w.run("register", bad({ endpoint: "https://fcm.googleapis.com.example.com/x" })), /올바르지/);
  assert.throws(() => w.run("register", bad({ p256dh: Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 1)]).toString("base64url") })), /올바르지/);
  assert.equal(w.run("view").devices.length, 1);
});

test("arrival is recorded and the start values cannot break out of the page", () => {
  const w = ready();
  w.run("test");
  const p = w.pushes.at(-1);
  w.now += 9000;
  w.run("receipt", String(p.s), String(p.s + 2400));
  w.run("receipt", "1", "2");
  assert.deepEqual(w.run("view").receipts.map(r => r.g - r.s), [2400]);
  assert.doesNotMatch(w.code_("doGet")({ parameter: { r: "</script><script>alert(1)" } }).html, /<\/script><script>alert/);
});

test("size: the state of a large sheet fits, and time stays within the daily limit", () => {
  const big = [HEAD];
  for (let i = 0; i < 3000; i++) big.push(row(i, `요청 ${i} ${i * 7919}`, { who: `직원 ${i % 40}`, dept: `부서 ${i % 25}`, date: `2026-${i % 12}-${i % 28}`, place: `${i % 9}층 ${i}` }));
  const w = ready(big), size = Object.entries(w.props).reduce((n, [k, v]) => n + Buffer.byteLength(k + v), 0);
  console.log(`# 3000건 저장 크기 ${Math.round(size / 1024)} KB (두 벌이 겹치는 순간 ${Math.round(2 * size / 1024)} KB, 한도 500 KB)`);
  assert.ok(2 * size < 500 * 1024);
  const began = process.hrtime.bigint();
  w.values.push(row(9999, "누수"));
  assert.equal(w.pass(1).length, 1);
  console.log(`# 3000건 확인과 발송의 계산 ${Number((process.hrtime.bigint() - began) / 1000000n)} ms`);
  // Five seconds a run would use 90 minutes by the evening. The script slows down before that.
  let runs = 0, used = 0;
  for (let m = 0; m < 1440; m++) if (w.code_("turn")(Date.parse("2026-03-02T15:00:00Z") + m * 60000, w.code_("POLICY"), used)) { runs++; used += 5000; }
  console.log(`# 하루 ${runs}회 확인, 한 번에 5초이면 ${Math.round(used / 60000)}분 (한도 90분)`);
  assert.ok(used < 90 * 60000);
});

test("a request fits the app's own model", async () => {
  const { add } = await import("../docs/workspace/model.js"), w = ready();
  w.values.push(row(4, "누수", { place: "3층" }));
  w.pass(1);
  const convert = x => JSON.parse(JSON.stringify(w.code_("toWorkspace")(x, w.now))), first = convert(unread(w)[0]);
  const data = { cases: [], requests: [first.request] }, made = add(data, first.record);
  assert.deepEqual([made.result, made.data.cases[0].request, made.data.cases[0].share], ["created", first.request.id, "private"]);
  assert.equal(add(made.data, first.record).result, "duplicate");
  w.run("finish", unread(w)[0].id, true);
  w.pass(1);
  const last = convert(w.run("view").list.find(x => x.state === "done" && !x.old)), ended = add(made.data, { ...last.record, case: made.case });
  assert.deepEqual([ended.result, ended.data.cases.length, ended.data.cases[0].actions.length], ["updated", 1, 2]);
});

test("the check of the installation names the next step and finds what is broken", () => {
  const w = world("2026-03-02T01:00:00Z"), run = () => w.run("setupCheck"), next = () => run().find(x => !x.ok);
  w.values = [HEAD, row(1, "전구 교체")];
  assert.equal(next().name, "웹 앱 배포");
  w.run("doGet", {});
  assert.equal(next().name, "이 휴대폰 등록");
  w.run("register", w.device());
  assert.equal(next().name, "시험 알림 수신");
  w.run("receipt", String(w.now), String(w.now + 900));
  assert.deepEqual([next().name, next().bad], ["시트 연결", false]);
  const { sheet, gid, row: at, cols } = w.run("inspect", "https://docs.google.com/spreadsheets/d/1234567890abcdefghijklmn/edit#gid=7");
  w.run("start", { sheet, gid, row: at, cols });
  assert.ok(run().every(x => x.ok), JSON.stringify(run()));
  assert.equal(w.pushes.length, 0, "checking sends nothing");
  const kept = JSON.stringify(w.props);
  run();
  assert.equal(JSON.stringify(w.props), kept, "checking changes nothing");
  assert.doesNotMatch(JSON.stringify(run()), /전구/);
  w.broken = "GoogleJsonResponseException: API call failed with error: The caller does not have permission";
  assert.deepEqual([next().name, next().bad], ["시트 연결", true]);
  assert.match(next().fix, /보기 권한을 요청/);
  assert.match(w.run("view").error, /보기 권한을 요청/);
  w.run("stop");
  w.broken = null;
  assert.equal(next().name, "자동 확인");
  w.code_("Sheets = undefined");
  assert.match(next().fix, /appsscript\.json/);
});

test("every known error is recognised, and an unknown one is shown as it is", () => {
  const w = world("2026-03-02T01:00:00Z"), explain = w.code_("explain");
  for (const [words, answer] of [["ParseError: Unexpected token = Line 107", "코드 복사"], ["Script function not found: doGet", "저장한 뒤"],
    ["Google Sheets API has not been used in project 1 before or it is disabled", "서비스"], ["Service invoked too many times for one day: urlfetch", "기다리면"],
    ["This operation is not supported for this document", "엑셀"], ["Requested entity was not found.", "보기 권한"]]) assert.ok(explain(new Error(words)).includes(answer), words);
  assert.equal(explain("처음 보는 오류"), "처음 보는 오류");
});

/** A phone registered at 01:07 in Korea whose first test was accepted (#186). */
function phone() {
  const w = world("2026-12-26T16:07:00Z");
  w.run("doGet", {});
  w.run("register", w.device("one"));
  w.run("test");
  w.now += 60000;
  return w;
}
const step = (w, name) => w.run("setupCheck").find(x => x.name === name);

test("registering again is not reported as expired because the old address is dead", () => {
  const w = phone(), key = w.props.vapid;
  w.code = url => (url.endsWith("one") ? 410 : 201);
  w.run("register", w.device("two"));
  w.run("test");
  const { devices, trouble } = w.run("view");
  assert.deepEqual(devices.map(d => d.sent), ["Google 알림 서버가 받음"]);
  assert.equal(trouble.old, 1);
  assert.match(trouble.text, /할 일이 없습니다/);
  assert.ok(step(w, "이 휴대폰 등록").ok);
  assert.equal(w.props.vapid, key, "the key stays, so other registrations stay valid");
  w.now += 25 * 3600000;
  w.run("test");
  assert.equal(w.run("view").trouble, null);
});

test("the wrong words an earlier code left behind are gone once the code is replaced (#195)", () => {
  const w = phone(), left = JSON.stringify({ at: w.now, text: "휴대폰 등록이 만료되었습니다. 다시 등록해 주세요." });
  w.props.pushTrouble = left;
  assert.equal(w.run("view").trouble, null);
  assert.ok(step(w, "이 휴대폰 등록").ok);
  assert.equal(w.props.pushTrouble, left, "looking changes nothing");
  w.run("forget", w.run("view").devices[0].id); // with no registration left the words are true
  assert.match(w.run("view").trouble.text, /만료/);
});

test("the running code tells its version", () => {
  const w = phone(), { version, level } = w.run("view");
  assert.deepEqual({ version, level }, JSON.parse(require("node:fs").readFileSync(require("node:path").join(__dirname, "../docs/workspace/alert/version.json"), "utf8")));
});

test("the address the phone gave up is replaced without being tried", () => {
  const w = phone();
  w.run("register", w.device("two", { was: "https://fcm.googleapis.com/fcm/send/one" }));
  w.run("test");
  assert.deepEqual(w.pushes.map(p => p.url.slice(-3)), ["one", "two"]);
  assert.equal(w.run("view").trouble, null);
});

test("a new registration refused at once is tried once more, then explained and not accepted again", () => {
  for (const code of [404, 410]) {
    const w = phone();
    w.run("forget", w.run("view").devices[0].id);
    w.code = code;
    w.run("register", w.device("two"));
    assert.throws(() => w.run("test"), new RegExp(`방금 만든 등록.*${code}.*Chrome`));
    assert.equal(w.pushes.filter(p => p.url.endsWith("two")).length, 2);
    assert.deepEqual(w.run("view").devices, []);
    assert.throws(() => w.run("register", w.device("two")), /이미 만료된/);
    assert.match(w.run("phoneLink"), /&gone=[\w-]{8}$/);
    assert.doesNotMatch(JSON.stringify(w.run("view")), /fcm\/send|googleapis/);
  }
  const w = phone(); // a passing refusal does not cost the registration
  let first = true;
  w.code = () => (first ? (first = false, 410) : 201);
  w.run("test");
  assert.deepEqual([w.run("view").devices.length, w.run("view").trouble ?? null], [1, null]);
});

test("each kind of refusal says what to do and keeps the registration", () => {
  const w = phone();
  for (const [code, words] of [[403, /거부했습니다\(403\)/], [302, /거부했습니다\(302\)/], [429, /잠시.*429/], [503, /잠시.*503/], ["down", /연결하지 못했습니다/]]) {
    w.code = code;
    assert.throws(() => w.run("test"), words);
    assert.equal(w.run("view").devices.length, 1);
    assert.match(step(w, "이 휴대폰 등록").fix, words);
  }
  w.code = 201;
  w.run("test");
  assert.equal(w.run("view").trouble, null);
});

test("a registration cannot slip in while alerts are being sent, and an old receipt proves nothing about a new one", () => {
  const w = phone();
  w.run("receipt", String(w.now), String(w.now + 500));
  assert.ok(step(w, "시험 알림 수신").ok);
  w.now += 60000;
  w.run("register", w.device("two"));
  assert.match(step(w, "시험 알림 수신").fix, /시험 알림 보내기/);
  w.run("test");
  assert.match(step(w, "시험 알림 수신").fix, /알림 서버까지는/);
  w.locked = true;
  for (const [name, ...args] of [["register", w.device("three")], ["test"], ["phoneLink"]]) assert.throws(() => w.run(name, ...args), /다른 작업/);
});

// ---- Finished projects (#211) ----
const NEWS = (more = {}, id = "app-1-trial") => ({ projects: [{ id: "app", name: "가상 앱" }, { id: "two", name: "둘째 앱" }],
  events: [{ id, project: "app", version: "1", stage: "trial", line: "첫 시험판", at: "2026-03-01T00:00:00Z", until: "2026-03-08T00:00:00Z", ...more }] });
/** Only the page was opened and a phone registered: no sheet. */
function phoneOnly(at = "2026-03-02T01:00:00Z") {
  const w = world(at);
  w.run("doGet", {});
  w.run("register", w.device());
  w.news = NEWS();
  return w;
}

test("a finished project is announced once, without a sheet", () => {
  const w = phoneOnly();
  const [p, ...rest] = w.pass(60);
  assert.deepEqual(rest, []);
  assert.deepEqual([p.k, p.p, p.e, p.t, p.b], ["app", "app", "app-1-trial", "가상 앱 시험판", "첫 시험판 (1) 눌러서 설치하거나 여세요."]);
  assert.equal(p.u, undefined, "the private address of the script is not needed");
  assert.match(p.headers.Topic, /^[\w-]{1,32}$/);
  assert.ok(Number(p.headers.TTL) > 86400 * 5 && Number(p.headers.TTL) <= 86400 * 6, "an offline phone gets it until it expires");
  w.run("doGet", {});
  assert.deepEqual(w.triggers.map(t => t.name), ["news"], "opened again: still one trigger");
  w.news = NEWS({ update: true, stage: "final", version: "2", at: "2026-03-02T01:30:00Z" }, "app-2-final");
  assert.deepEqual(w.pass(30).map(p => p.t), ["가상 앱 완료 업데이트"]);
});

test("old, future, expired and malformed project alerts stay quiet, and so does the night", () => {
  for (const more of [{ until: "2026-03-01T12:00:00Z" }, { at: "2026-03-05T00:00:00Z" }, { id: "../x" }, { project: "none" }]) {
    const w = phoneOnly();
    w.news = NEWS(more);
    assert.deepEqual(w.pass(30), [], JSON.stringify(more));
  }
  const w = phoneOnly("2026-03-02T13:30:00Z"); // 22:30 in Korea
  assert.deepEqual(w.pass(8 * 60), []);
  assert.equal(w.pass(60).length, 1);
  const two = phoneOnly();
  two.news.events.push({ ...two.news.events[0], id: "app-2-trial", version: "2", at: "2026-03-02T00:00:00Z" });
  assert.deepEqual(two.pass(30).map(p => p.e), ["app-2-trial"], "only the newest version is news");
});

test("a project alert is tried again, goes out by mail after an hour, and never both", () => {
  const w = phoneOnly();
  w.code = 503;
  assert.equal(w.pass(20).length, 4);
  w.code = 201;
  assert.equal(w.pass(60).length, 1);
  assert.equal(w.mails.length, 0);
  const lost = phoneOnly();
  lost.code = "down";
  lost.pass(120);
  assert.equal(lost.mails.length, 1);
  assert.match(lost.mails[0].body, /install\/\?p=app&e=app-1-trial/);
  lost.code = 201;
  assert.deepEqual(lost.pass(30), []);
});

test("an unreadable project list is said and does not stop the work requests", () => {
  const w = ready();
  for (const [news, words] of [["down", /no network/], ["{", /JSON/], [undefined, /404/]]) {
    w.news = news;
    w.pass(5);
    assert.match(w.run("view").news.error, words);
  }
  w.values.push(row(4, "누수"));
  assert.deepEqual(kinds(w.pass(1)), ["new"]);
  w.news = NEWS();
  assert.deepEqual(kinds(w.pass(5)), ["app"]);
  assert.equal(w.run("view").news.error, "");
});

test("project alerts and the sheet are switched separately", () => {
  const w = ready();
  w.news = NEWS();
  w.run("stop");
  assert.deepEqual([w.run("view").on, w.run("view").news.on], [false, true]);
  assert.deepEqual(kinds(w.pass(5)), ["app"]);
  w.run("setNews", false);
  w.run("doGet", {});
  assert.deepEqual(w.triggers, []);
  w.run("setNews", true);
  assert.deepEqual(w.pass(30), [], "switched on again: nothing is repeated");
});

// ---- Month tabs, the words of an alert, and alerts at any hour (#256). The columns are those of the real form; every row is made up. ----
const FORM = ["no", "신청날짜", "신청부서", "신청자", "내선번호", "신청카테고리", "신청내용", "처리여부", "비고"];
const ask = (n, date, title, more = {}) => [String(n), date, more.dept ?? "부서 가", more.who ?? "직원 가", more.ext ?? "0000", more.kind ?? "시설", title, more.done ?? "", more.note ?? ""];
const sheetOf = (...rows) => [["업무 협조 신청"], [], ["안내"], [], [], [], [...FORM], ...rows];
const tab = (sheetId, title, values) => ({ sheetId, title, gridProperties: {}, values });
const LINK = "https://docs.google.com/spreadsheets/d/1234567890abcdefghijklmn/edit";
/** Wednesday 30 December 2026, 10:00 in Korea. */
function monthly(policy = {}, at = "2026-12-30T01:00:00Z") {
  const w = world(at);
  w.tabs = [tab(7, "26년 12월"), tab(5, "26년 11월", sheetOf(ask(1, "2026-11-02", "지난달 요청"))), tab(6, "작성 방법", sheetOf(ask(1, "2026-12-01", "예시 줄")))];
  w.values = sheetOf(ask(1, "2026-12-01", "전구 교체", { done: "완료" }), ask(2, "2026-12-28", "의자 수리"));
  w.run("doGet", {});
  w.run("register", w.device());
  w.found = w.run("inspect", LINK);
  w.count = w.run("start", w.found);
  w.run("setPolicy", { ...w.run("view").policy, daily: false, ...policy });
  return w;
}

test("the real form is recognised: header on row 7, and the running number is never the key", () => {
  const w = monthly();
  assert.equal(w.found.gid, 7, "an address without a tab opens this month");
  assert.equal(w.found.row, 6);
  assert.deepEqual(w.found.cols, { title: "신청내용", dept: "신청부서", person: "신청자", date: "신청날짜", detail: "비고", status: "처리여부", category: "신청카테고리", ext: "내선번호" });
  assert.equal(w.count, 2);
  w.run("start", { ...w.found, cols: { ...w.found.cols, key: "no" } });
  assert.equal(JSON.parse(w.props.config).cols.key, undefined);
  w.values.splice(7, 0, ask(1, "2026-12-30", "창문 수리"));
  w.values.slice(8).forEach((r, i) => { r[0] = String(i + 2); });
  assert.deepEqual(kinds(w.pass(5)), ["new"]);
  assert.equal(w.pushes.at(-1).b, undefined, "no words unless the owner asked for them");
});

test("a new month's tab is followed: its first requests alert, copied rows and other tabs do not", () => {
  const w = monthly();
  // Made as a copy of December, then emptied and filled.
  w.tabs.push(tab(8, "27년 1월", w.values.map(r => [...r])));
  assert.deepEqual(w.pass(3), [], "the copy");
  w.tabs.at(-1).values = sheetOf(ask(1, "2026-12-28", "의자 수리"), ask(2, "2027-01-02", "누수"), ask(3, "2027-01-02", "프린터 고장"));
  assert.deepEqual(kinds(w.pass(1)), ["new", "new"], "a carried-over row is not new");
  w.tabs.push(tab(9, "2027년2월", sheetOf(ask(1, "2027-02-01", "토너"))));
  assert.deepEqual(kinds(w.pass(1)), ["new"], "spaces and four digits");
  for (const [i, name] of ["비품 목록", "27년 1월의 사본", "27년 13월", "26년 10월", "통계 27년 3월"].entries()) w.tabs.push(tab(20 + i, name, sheetOf(ask(1, "2027-01-05", `딴 탭 ${i}`))));
  w.pushes.length = 0;
  w.pass(9);
  assert.ok(w.pushes.every(p => p.k !== "tab" && p.k !== "month"));
  assert.doesNotMatch(JSON.stringify(w.run("view").list), /딴 탭|예시 줄|지난달/);
  assert.deepEqual(w.run("view").months.good, ["2027년2월", "27년 1월", "26년 12월"]);
  w.values.push(ask(3, "2026-12-31", "늦게 적은 요청"));
  assert.ok(kinds(w.pass(1)).includes("new"), "the old month is still read");
});

test("a request moved to the next month keeps its state, and the same words on another day are new", () => {
  const w = monthly();
  w.values.push(ask(3, "2026-12-30", "누수"));
  const [first] = w.pass(1);
  w.tabs.push(tab(8, "27년 1월", sheetOf(w.values.pop())));
  assert.deepEqual(w.pass(3), []);
  assert.equal(unread(w)[0].id, first.r);
  w.tabs.at(-1).values.push(ask(2, "2027-01-04", "의자 수리"));
  assert.deepEqual(kinds(w.pass(1)), ["new"]);
  const plain = world("2026-12-30T01:00:00Z"); // days without a month cannot tell a copy from a new request
  assert.equal(plain.code_("merge")([[{ marks: ["", "a"], dated: false }], [{ marks: ["", "a"], dated: false }]]).length, 2);
});

test("a month's tab with other columns is said once and does not stop the rest; one that broke stops nothing silently", () => {
  const w = monthly();
  w.tabs.push(tab(8, "27년 1월", [["아직 만드는 중"]]));
  assert.deepEqual(w.pass(8), []);
  assert.deepEqual(kinds(w.pass(120)), ["month"]);
  assert.deepEqual(w.run("view").months.odd, ["27년 1월"]);
  w.tabs.at(-1).values = sheetOf(ask(1, "2027-01-02", "누수")).slice(1); // the header one row higher
  assert.deepEqual(kinds(w.pass(1)), ["new"]);
  w.run("see", unread(w)[0].id);
  w.tabs.at(-1).values = [["제목 줄이 지워짐"]];
  w.pass(5);
  assert.match(w.run("view").health.error, /양식이 바뀌었습니다/);
  w.now += 3 * 86400000;
  w.tabs.at(-1).values = sheetOf(ask(1, "2027-01-02", "누수"));
  w.pushes.length = 0;
  w.pass(5);
  assert.deepEqual(w.pushes, [], "known requests stay known after the repair");
});

test("a month without a tab is said from the fourth on, and old months are let go without alerts", () => {
  const w = monthly();
  w.now = Date.parse("2027-01-04T01:00:00Z");
  assert.deepEqual(kinds(w.pass(60)), ["month"]);
  assert.equal(w.run("view").months.missing, true);
  w.tabs.push(...[1, 2, 3, 4].map(m => tab(30 + m, `27년 ${m}월`, sheetOf(ask(1, `2027-0${m}-01`, `요청 ${m}`)))));
  w.pass(1);
  w.run("view").list.forEach(x => w.run("see", x.id));
  w.now = Date.parse("2027-04-05T01:00:00Z");
  w.pushes.length = 0;
  w.pass(60);
  assert.deepEqual(w.pushes, []);
  assert.deepEqual(w.run("view").months.good, ["27년 4월", "27년 3월", "27년 2월", "26년 12월"]);
});

/** 65 requests connected by the code before #256: no month, no places, none of the later settings, the title column picked by hand. */
function earlier(tabs = []) {
  const w = monthly();
  w.values = sheetOf(...Array.from({ length: 65 }, (_, i) => ask(i + 1, `2026-12-${String(i % 28 + 1).padStart(2, "0")}`, `요청 ${i}`, { who: `직원 ${i % 9}`, done: i % 3 ? "" : "완료" })));
  w.tabs.push(...tabs);
  delete w.props.config; // the first connection
  w.count = w.run("start", w.found);
  w.run("setPolicy", { ...w.run("view").policy, daily: false, every: 7 });
  w.run("phoneLink"); // makes the key
  const config = JSON.parse(w.props.config), policy = JSON.parse(w.props.policy), items = w.code_("loadItems")();
  delete config.month; delete config.cols.category; delete config.cols.ext;
  delete policy.preview; delete policy.previewWords; delete policy.newAnytime; delete w.props.tabs; delete w.props.made;
  items.forEach(x => { delete x.p; });
  items[4].d = w.now;
  w.code_("saveItems")(items);
  Object.assign(w.props, { config: JSON.stringify(config), policy: JSON.stringify(policy) });
  w.ids = items.map(x => x.i);
  return w;
}
const kept = w => w.code_("loadItems")();

test("a sheet connected before months were followed goes on without connecting again (#261)", () => {
  const w = earlier([tab(9, "27년 2월", sheetOf(ask(1, "2027-02-01", "미리 적은 요청")))]); // there when it was connected
  w.tabs.push(tab(8, "27년 1월", sheetOf(ask(1, "2027-01-02", "누수")))); // made since
  assert.equal(w.count, 66);
  const same = ["devices", "vapid", "policy", "app"].map(k => w.props[k]);
  w.values[7 + 64][6] = "그사이 고친 제목"; // edited while the code was replaced
  const sent = w.pass(1);
  assert.deepEqual(kinds(sent), ["new"], "only the request in the tab made since");
  assert.equal(unread(w)[0].cells[1], "누수");
  assert.deepEqual(["devices", "vapid", "policy", "app"].map(k => (k === "devices" ? JSON.parse(w.props[k])[0].endpoint : w.props[k])), [JSON.parse(same[0])[0].endpoint, ...same.slice(1)]);
  assert.deepEqual(kept(w).slice(0, 65).map(x => x.i), w.ids.slice(0, 65));
  assert.ok(kept(w)[4].d, "finished stays finished");
  const config = JSON.parse(w.props.config);
  assert.deepEqual([config.month > 0, config.gid, config.cols.title, config.cols.category], [true, 7, "신청내용", "신청카테고리"]);
  assert.deepEqual(w.run("view").months.good, ["27년 2월", "27년 1월", "26년 12월"]);
  w.run("see", unread(w)[0].id);
  assert.deepEqual(w.pass(60), [], "nothing about the 65 or a new tab");
  w.values.push(ask(66, "2026-12-30", "정전"));
  assert.deepEqual(kinds(w.pass(1)), ["new"]);
});

test("months that were there at the connection are taken over in silence and counted", () => {
  const w = earlier();
  const config = JSON.parse(w.props.config);
  w.tabs.push(tab(8, "27년 1월", sheetOf(ask(1, "2027-01-02", "누수"))));
  w.props.config = JSON.stringify({ ...config, known: [...config.known, 8] });
  assert.deepEqual(w.pass(30), []);
  assert.equal(w.run("view").health.wide.quiet, 1);
  w.tabs.at(-1).values.push(ask(2, "2027-01-03", "정전"));
  assert.deepEqual(kinds(w.pass(1)), ["new"]);
});

test("the change to months survives a run that dies in the middle, and a tab without a month's name stays as it was", () => {
  const w = earlier();
  w.tabs.push(tab(8, "27년 1월", sheetOf(ask(1, "2027-01-02", "누수"))));
  w.code_("var realSave = saveItems; saveItems = items => { realSave(items); throw new Error('killed'); }; var realAudit = audit; audit = () => {};"); // a killed run does not get that far
  assert.deepEqual(w.pass(1), []);
  w.code_("saveItems = realSave; audit = realAudit;");
  assert.deepEqual(kinds(w.pass(1)), ["new"]);
  assert.deepEqual(w.pass(5), []);
  const v = earlier();
  v.tabs[0].title = "업무협조";
  assert.deepEqual(v.pass(30), []);
  assert.equal(v.run("view").months, undefined);
});

test("only an empty cell that is filled is new: edits, marks, sorting and reading again are not (#261)", () => {
  const w = earlier(), at = n => 6 + n;
  w.pass(1);
  const silent = (what, change) => { change(); assert.deepEqual(w.pass(12), [], what); };
  silent("another title", () => { w.values[at(3)][6] = "완전히 다른 말"; });
  silent("title, date and remark", () => { Object.assign(w.values[at(4)], { 1: "2026-12-29", 6: "또 다른 말", 8: "비고" }); });
  silent("the last row", () => { w.values[at(65)][6] = "마지막 줄 수정"; });
  silent("neighbours at once", () => { for (const n of [10, 11, 12]) w.values[at(n)][6] = `이웃 ${n}`; });
  silent("finished and back", () => { w.values[at(2)][7] = "완료"; });
  silent("not finished any more", () => { w.values[at(2)][7] = ""; w.values[at(1)][7] = ""; });
  silent("sorted", () => { w.values = [...w.values.slice(0, 7), ...w.values.slice(7).sort((a, b) => (a[6] < b[6] ? -1 : 1))]; });
  silent("sorted and edited in the same minute", () => { w.values = [...w.values.slice(0, 7), ...w.values.slice(7).reverse()]; w.values[at(20)][6] = "정렬하면서 수정"; });
  silent("a row without a title", () => { w.values.push(ask(66, "2026-12-30", "")); });
  silent("the rest of the row", () => { w.values[at(66)][2] = "부서 나"; w.values[at(66)][8] = "비고 먼저"; });
  assert.equal(kept(w).length, 65);
  w.values[at(66)][6] = "누수";
  w.values[at(65)][6] = "바로 위도 같은 때 수정";
  assert.deepEqual(kinds(w.pass(1)), ["new"]);
  assert.equal(unread(w)[0].cells[1], "누수");
  w.run("see", unread(w)[0].id);
  // Only the title is needed, wherever the row is.
  w.values.push(["", "", "", "", "", "", "제목만"]);
  assert.deepEqual(kinds(w.pass(1)), ["new"]);
  w.run("see", unread(w)[0].id);
  w.values.splice(at(30), 0, ask(0, "2026-12-30", "가운데 넣은 요청", { who: "직원 새" }));
  w.values[at(31)][6] = "넣은 줄 아래를 같은 때 수정";
  assert.deepEqual(kinds(w.pass(1)), ["new"]);
  assert.equal(unread(w)[0].cells[1], "가운데 넣은 요청");
  w.run("see", unread(w)[0].id);
  // One deleted and another written at the end in the same minute.
  w.values.splice(at(5), 1);
  w.values.push(ask(68, "2026-12-30", "삭제와 함께 온 요청"));
  assert.deepEqual(kinds(w.pass(1)), ["new"]);
  w.run("see", unread(w)[0].id);
  // Emptied, seen as empty, and filled with another request.
  w.values[at(8)][6] = "";
  assert.deepEqual(w.pass(1), []);
  Object.assign(w.values[at(8)], { 6: "비운 뒤 새로 적음", 7: "" });
  assert.deepEqual(kinds(w.pass(1)), ["new"]);
  assert.ok(w.run("view").list.filter(x => x.edited).length >= 5, "edits are shown in the list");
});

test("a request that was finished when it was found does not alert when the mark is taken away", () => {
  const w = monthly();
  w.values.push(ask(3, "2026-12-30", "누수", { done: "완료" }));
  assert.deepEqual(w.pass(1), []);
  w.values.at(-1)[7] = "";
  assert.deepEqual(w.pass(30), []);
  assert.deepEqual(w.run("view").list.filter(x => !x.old).map(x => x.state), ["seen"]);
});

test("a request copied to the next month and edited in either tab is not new", () => {
  for (const which of [0, 1]) {
    const w = monthly();
    w.tabs.push(tab(8, "27년 1월", w.values.map(r => [...r])));
    assert.deepEqual(w.pass(2), []);
    const rows = [w.values, w.tabs.at(-1).values][which];
    rows[8][6] = "의자 두 개 수리";
    assert.deepEqual(w.pass(30), []);
    rows.push(ask(9, "2026-12-30", "누수"));
    assert.deepEqual(kinds(w.pass(1)), ["new"]);
  }
});

test("where two requests cannot be told apart: another person's request over an old one alerts, the same person's is shown as edited", () => {
  const w = monthly(), last = w.values.length - 1;
  w.values[last] = ask(2, "2026-12-30", "누수", { dept: "부서 나", who: "직원 나" });
  assert.deepEqual(kinds(w.pass(1)), ["new"]);
  w.run("see", unread(w)[0].id);
  w.values[last] = ask(2, "2026-12-30", "프린터 고장", { dept: "부서 나", who: "직원 나" });
  assert.deepEqual(w.pass(1), []);
  assert.ok(w.run("view").list.find(x => x.cells[1] === "프린터 고장").edited);
});

test("connecting the same sheet again keeps what was read and finished", () => {
  const w = monthly();
  w.values.push(ask(3, "2026-12-30", "누수"), ask(4, "2026-12-30", "정전"));
  w.pass(1);
  const [a, b] = unread(w);
  w.run("finish", a.id, true);
  w.values.push(ask(5, "2026-12-30", "그사이"));
  w.run("start", { ...w.found, cols: { ...w.found.cols, detail: "" } });
  const list = w.run("view").list;
  assert.equal(list.find(x => x.id === a.id).state, "done");
  assert.deepEqual(unread(w).map(x => x.id), [b.id]);
});

test("replaced code makes the triggers again once, and leaves a paused check paused", () => {
  const w = earlier(), old = [...w.triggers];
  w.run("doGet", {});
  assert.deepEqual(w.triggers.map(t => t.name).sort(), ["news", "tick"]);
  assert.ok(w.triggers.every(t => !old.includes(t)));
  const made = [...w.triggers];
  w.run("doGet", {});
  assert.ok(w.triggers.every(t => made.includes(t)));
  w.pass(1);
  assert.equal(w.run("view").health.code, w.run("view").version);
  w.run("stop");
  delete w.props.made;
  w.run("doGet", {});
  assert.deepEqual(w.triggers.map(t => t.name), ["news"]);
});

test("the words in an alert come from the list only", () => {
  const w = monthly({ preview: true, previewWords: ["제세동기"] });
  const said = (title, more) => w.code_("gist")(w.code_("FIELDS").map(f => ({ title, category: "시설", person: "홍길동", detail: "", ...more })[f.id] ?? ""), w.run("view").policy);
  for (const [title, words, more] of [["3층 전구교체 부탁드립니다", "시설 · 3층 전구 교체"], ["홍길동 자리 프린터 토너 교체", "시설 · 프린터 토너 교체"], ["제세동기 점검", "시설 · 제세동기 점검"],
    ["김철수 환자 침대 수리", "시설"], ["302호 박영희님 침대 수리", "시설 · 침대 수리"], ["전화기 010-1234-5678 고장", "시설"], ["모니터 a@example.com", "시설"], ["침대 수리", "시설", { detail: "환자 이름" }],
    ["확인 요청", "시설"], ["알 수 없는 말", "", { category: "이순신" }], ["전구 교체", "전구 교체", { category: "환자 이송" }], ["비밀번호 변경", "", { category: "" }]]) assert.equal(said(title, more), words, title);
});

test("a new request shows its words when the owner turned them on, and never the raw text", () => {
  const w = monthly({ preview: true });
  w.values.push(ask(3, "2026-12-30", "홍길동 방 3층 화장실 누수 급해요", { who: "홍길동" }));
  const [p] = w.pass(1);
  assert.deepEqual([p.k, p.b], ["new", "시설 · 3층 누수"]);
  assert.doesNotMatch(JSON.stringify(w.pushes) + JSON.stringify(w.props), /홍길동|급해요/);
  w.values[w.values.length - 1][6] = "홍길동 방 3층 화장실 누수 급해요 (수정)";
  w.pass(1);
  for (let i = 0; i < 5; i++) w.values.push(ask(4 + i, "2026-12-30", `창문 수리 ${i}`));
  assert.equal(w.pass(1).at(-1).b, undefined, "several at once: only the count");
  w.code = "down";
  w.values.push(ask(20, "2026-12-30", "유리 파손"));
  w.pass(1);
  assert.doesNotMatch(JSON.stringify(w.mails), /유리|파손/);
});

test("new requests at any hour is a choice of its own, and reminders still wait for the morning", () => {
  for (const [newAnytime, first] of [[false, 0], [true, 1]]) {
    const w = monthly({ newAnytime }, "2026-12-30T12:00:00Z"); // 21:00
    w.values.push(ask(3, "2026-12-30", "누수"));
    assert.equal(w.pass(120).length, first);
    w.now = Date.parse("2026-12-30T23:29:00Z");
    assert.deepEqual(kinds(w.pass(2)), [newAnytime ? "again" : "new"]);
  }
});

test("all months are read with one call", () => {
  const w = monthly();
  w.pass(1); // the full check, once a day, reads for itself
  w.tabs.push(tab(8, "27년 1월", sheetOf()), tab(9, "27년 2월", sheetOf()));
  w.batches = 0;
  w.pass(1);
  assert.equal(w.batches, 1);
});

// ---- The ledger and the full check of 18:00 (#269) ----
const health = w => JSON.parse(w.props.health);

test("changes are found with no page open, and the longest wait is measured", () => {
  const w = monthly(), last = w.values.length;
  w.pass(3);
  assert.equal(health(w).change, undefined, "looking again changes nothing");
  for (const [what, edit] of [["added", () => w.values.push(ask(3, "2026-12-30", "누수"))], ["edited", () => { w.values[last][6] = "누수 급함"; }],
    ["marked", () => { w.values[last][7] = "완료"; }], ["marked", () => { w.values[last][7] = ""; }], ["gone", () => w.values.pop()]]) {
    edit();
    w.pass(1);
    const { at, wait, ...found } = health(w).change;
    assert.deepEqual([at, wait, found], [w.now, 60000, { added: 0, edited: 0, marked: 0, gone: 0, [what]: 1 }], what);
  }
  w.values = [...w.values.slice(0, 7), ...w.values.slice(7).reverse()];
  w.pass(1);
  assert.notEqual(health(w).change.at, w.now, "sorting is not a change");
  // 18:30: every five minutes.
  w.now = Date.parse("2026-12-30T09:30:00Z");
  w.pass(5);
  w.values.push(ask(4, "2026-12-30", "저녁 요청"));
  w.pass(5);
  assert.deepEqual([health(w).change.added, health(w).change.wait], [1, 300000]);
});

test("the full check runs once from 18:00 without a trigger of its own", () => {
  const w = monthly({}, "2026-12-30T08:50:00Z"); // 17:50
  w.pass(5);
  assert.equal(health(w).audit.day, "2026-12-29", "the first one is made up for at once");
  const made = w.triggers.length, first = health(w).audit.at;
  w.pass(4); // 17:59
  assert.equal(health(w).audit.at, first);
  w.pass(1);
  const { audit } = health(w);
  assert.deepEqual([audit.day, audit.at, audit.rows, audit.done, audit.tabs, audit.fixed], ["2026-12-30", Date.parse("2026-12-30T09:00:00Z"), 2, 1, 1, { added: 0, edited: 0, marked: 0, gone: 0 }]);
  w.pass(300);
  assert.equal(health(w).audit.at, audit.at);
  assert.equal(w.triggers.length, made);
  assert.doesNotMatch(JSON.stringify(w.props), /전구|의자|직원 가|부서 가/);
});

test("the full check tries again until it succeeds, also when the sheet comes back the next day", () => {
  const w = monthly({}, "2026-12-30T08:50:00Z");
  w.pass(5);
  w.broken = "The caller does not have permission";
  w.pass(30);
  assert.deepEqual([health(w).audit.day, health(w).auditError.day], ["2026-12-29", "2026-12-30"]);
  assert.ok(health(w).auditError.tries > 1);
  w.now = Date.parse("2026-12-31T00:00:00Z");
  w.values.push(ask(3, "2026-12-30", "그동안 적은 요청"));
  w.broken = null;
  w.pass(1);
  assert.deepEqual([health(w).audit.day, health(w).audit.rows, health(w).auditError], ["2026-12-30", 3, undefined]);
  assert.ok(health(w).audit.gap > 14 * 3600000, "how long nothing could be read is kept");
  assert.equal(unread(w).length, 1);
});

test("the full check puts right what the state had lost, alerts once and counts a request in two months once", () => {
  const w = monthly({ newAnytime: true }, "2026-12-30T08:50:00Z");
  w.tabs.push(tab(8, "27년 1월", sheetOf(ask(1, "2026-12-28", "의자 수리"))));
  w.pass(5);
  w.now = Date.parse("2026-12-30T08:59:30Z");
  // A request is written between the ordinary look and the second reading.
  const sheets = w.code_("Sheets").Spreadsheets.Values, read = sheets.batchGet;
  let n = 0;
  sheets.batchGet = (...a) => { if (++n === 2) w.values.push(ask(3, "2026-12-30", "누수")); return read(...a); };
  const alerts = w.pass(1);
  assert.deepEqual([health(w).audit.fixed.added, health(w).audit.rows, health(w).audit.twice, health(w).audit.tabs], [1, 3, 1, 2]);
  assert.deepEqual(kinds(alerts), ["new"]);
  assert.deepEqual(w.pass(5).length, 0);
});

test("only the ledger may be shown inside AB WORKSPACE (#277)", () => {
  const page = world("2026-12-28T01:00:00Z").code_("doGet");
  assert.equal(page({ parameter: { v: "ledger" } }).frames, "all");
  for (const parameter of [{}, { r: "1" }, { v: "Ledger" }, { s: "x" }]) assert.equal(page({ parameter }).frames, undefined);
});

test("the list of 070 numbers is kept whole or not at all, and no sheet is needed for it (#402)", () => {
  const w = world("2026-12-30T01:00:00Z");
  assert.equal(w.run("savePhones", "1000 070-0000-0001\r\n200 - 070 0000 0002"), 2);
  assert.deepEqual(w.run("ledger").phones, { 1000: "070-0000-0001", 200: "070-0000-0002" });
  for (const bad of ["", "1000", "1000 010-0000-0000", "1000 070-0000-0001\n<b>", "10000 070-0000-0001"]) assert.throws(() => w.run("savePhones", bad), /저장할 번호가 없습니다|줄을 읽지 못해/, bad);
  assert.equal(Object.keys(w.run("ledger").phones).length, 2);
});

test("a phone that does not answer does not hold up the ledger", () => {
  const w = monthly({ newAnytime: true }, "2026-12-30T08:59:00Z");
  w.values.push(ask(3, "2026-12-30", "누수"));
  w.code = "down";
  w.pass(3);
  assert.deepEqual([health(w).change.added, health(w).audit.day, health(w).audit.rows], [1, "2026-12-30", 3]);
});

test("replacing the code keeps the connection and starts the ledger by itself", () => {
  const w = earlier();
  delete w.props.health;
  w.props.health = JSON.stringify({ ok: w.now, fails: 0 }); // as the earlier version left it
  const kept = [w.props.devices, w.props.vapid];
  w.run("doGet", {});
  assert.deepEqual(w.pass(1), []);
  assert.deepEqual([w.props.devices, w.props.vapid], kept);
  assert.deepEqual([health(w).audit.rows, w.triggers.length], [65, 2]);
  assert.equal(w.run("ledger").sync.on, true);
});

test("the ledger reads the same from the script as from the exported workbook", async () => {
  const book = require("./live_ledger_book.cjs"), core = require("../prototypes/live-ledger/core.js"), w = monthly();
  const rows = [book.ask(1, "2026-12-01", "전구 교체"), book.ask(2, "2026-12-02", "프린터 고장", { done: "완료", note: "부품" })], old = [book.ask(1, "2026-11-02", "누수"), book.ask(2, "2026-12-01", "전구 교체")];
  w.values = book.month(...rows);
  w.tabs = [tab(7, "26년 12월"), tab(5, "26년 11월", book.month(...old)), tab(6, "작성 방법", book.month(book.ask(9, "2026-12-01", "예시")))];
  const got = w.run("ledger");
  assert.equal(got.error, undefined);
  assert.deepEqual(w.asked, { valueRenderOption: "UNFORMATTED_VALUE", dateTimeRenderOption: "SERIAL_NUMBER" });
  assert.deepEqual(core.collect(got.tabs), core.collect(await core.readBook(new Uint8Array(book.workbook([["26년 12월", w.values], ["26년 11월", w.tabs[1].values], ["작성 방법", null]])))));
  assert.equal(core.collect(got.tabs).rows.length, 3);
  w.broken = "The caller does not have permission";
  assert.deepEqual([w.run("ledger").tabs, w.run("ledger").gone], [[], true]);
  w.broken = "Internal error";
  assert.equal(w.run("ledger").gone, false);
  assert.equal(world("2026-12-30T01:00:00Z").run("ledger").gone, true, "nothing is connected");
});
