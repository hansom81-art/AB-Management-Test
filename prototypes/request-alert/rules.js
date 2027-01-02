// What counts as a new request, and when to alert. No Google services here, so the tests run it as it is.
const MIN = 60000, DAY = 1440 * MIN, KST = 540 * MIN;
const TITLE = 1, DATE = 4;
/** Columns the user can point at. `guess` is matched against the header with its spaces removed. */
const FIELDS = [
  { id: "key", name: "요청 번호(접수번호, 타임스탬프)", guess: /^(접수|요청|신청|문서|관리)번호$|^타임스탬프$|^timestamp$/i },
  { id: "title", name: "요청 내용", guess: /제목|(요청|신청|협조)(내용|사항|업무)|업무내용|건명|^내용$/ },
  { id: "dept", name: "요청 부서", guess: /부서|소속/ },
  { id: "person", name: "요청자", guess: /요청자|신청자|작성자|성명|이름/ },
  { id: "date", name: "요청일", guess: /(요청|신청|접수|작성|등록)(일|날짜)|^일자$|^날짜$/ },
  { id: "place", name: "위치", guess: /위치|장소|호실/ },
  { id: "detail", name: "상세 내용", guess: /상세|세부|비고|설명/ },
  { id: "due", name: "희망일", guess: /희망|기한|마감|완료예정/ },
  { id: "urgent", name: "긴급도", guess: /긴급|우선순위|중요도/ },
  { id: "status", name: "처리 상태", guess: /상태|진행|처리(결과|여부)|완료여부/ },
  // Shown only. They stand after the status, so the fingerprints saved by an earlier version still fit.
  { id: "category", name: "분류", guess: /카테고리|분류|유형|구분|종류/ },
  { id: "ext", name: "내선번호", guess: /내선|연락처|전화/ },
];
const MARKED = FIELDS.findIndex(f => f.id === "status"); // the fields before the status identify a row
/** A running number changes when a row is inserted, so it is never used as the request number. */
const RUNNING = /^(no\.?|번호|연번|순번|#)$/i;
const POLICY = {
  start: 510, end: 1050, days: [1, 2, 3, 4, 5], off: [], // 08:30-17:30, Monday to Friday, extra days off
  every: 10, max: 6, urgentEvery: 3, urgentMax: 10, urgentAnytime: true, newAnytime: false, daily: true,
  preview: false, previewWords: [], // words from the request in the alert: only after the owner turns it on
  doneWords: ["완료", "처리완료", "종료", "취소", "반려"],
  urgentWords: ["긴급", "매우긴급", "응급", "급함", "시급"],
};
const squash = text => String(text ?? "").replace(/\s+/g, "");

/** A short fingerprint, so that the contents of the sheet are not copied into the saved state. */
function mark(text) {
  const clean = squash(text);
  if (!clean) return "";
  let h = 0x811c9dc5;
  for (let i = 0; i < clean.length; i++) h = Math.imul(h ^ clean.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(36);
}

/** The likely header row (0-based) and the column name for each field. */
function guess(values) {
  let best = { row: 0, cols: {}, score: 0 };
  values.slice(0, 15).forEach((line, row) => {
    const cols = {}, used = new Set();
    for (const f of FIELDS) {
      const at = line.findIndex((name, i) => !used.has(i) && f.guess.test(squash(name)));
      if (at >= 0) { cols[f.id] = String(line[at]).trim(); used.add(at); }
    }
    const score = used.size + (cols.title ? 1 : 0);
    if (score > best.score) best = { row, cols, score };
  });
  return best;
}

/** Sheet values to requests. A row counts once its title is filled in; before that someone is still typing. */
function readRows(values, config, policy) {
  const header = (values[config.row] ?? []).map(squash);
  const at = FIELDS.map(f => (config.cols[f.id] ? header.indexOf(squash(config.cols[f.id])) : -1));
  const lost = FIELDS.filter((f, i) => config.cols[f.id] && at[i] < 0);
  if (at[TITLE] < 0 || lost.length) throw new Error(`시트의 양식이 바뀌었습니다. 찾지 못한 열: ${lost.map(f => f.name).join(", ") || "요청 내용"}`);
  return values.slice(config.row + 1).map((line, i) => ({ place: { [config.gid]: config.row + 1 + i }, cells: FIELDS.map((f, i) => (at[i] < 0 ? "" : String(line[at[i]] ?? "").trim())) }))
    .filter(({ cells }) => squash(cells[TITLE]))
    .map(({ cells, place }) => ({ cells, place, dated: /\d\D+\d/.test(cells[DATE]), marks: cells.slice(0, MARKED).map(mark),
      done: policy.doneWords.map(squash).includes(squash(cells[MARKED])),
      urgent: policy.urgentWords.map(squash).includes(squash(cells[MARKED - 1])) }));
}

/** The month a tab is named after ("26년 12월", "2026년12월") as one number, or 0. Nothing else may be in the name. */
function monthOf(title) {
  const m = squash(title).match(/^(\d{4}|\d\d)[년월](\d{1,2})월$/), month = m ? Number(m[2]) : 0;
  return month >= 1 && month <= 12 ? (Number(m[1]) % 100) * 12 + month : 0;
}
const monthAt = now => { const d = new Date(now + KST); return (d.getUTCFullYear() % 100) * 12 + d.getUTCMonth() + 1; };
/** The header in another month's tab may stand a few rows higher or lower. -1 when the columns are not all there. */
function headerRow(values, config) {
  const names = Object.values(config.cols).filter(Boolean).map(squash);
  const fits = line => { const have = (line ?? []).map(squash); return names.every(n => have.includes(n)); };
  return fits(values[config.row]) ? config.row : values.slice(0, 15).findIndex(fits);
}
/**
 * The rows of several months as one list, newest month first. A new month often starts as a copy of the last one, and open requests are
 * carried over: the same row in two tabs is one request. Without a month in its date it could be a new one, so then it stays separate.
 */
function merge(lists) {
  const seen = new Map();
  lists.forEach((rows, tab) => {
    const count = new Map();
    for (const row of rows) {
      const name = row.marks.join("."), nth = (count.get(name) ?? 0) + 1, id = `${name}#${nth}${row.dated ? "" : `@${tab}`}`;
      count.set(name, nth);
      const same = seen.get(id);
      if (same) { same.done = same.done || row.done; Object.assign(same.place, row.place); } else seen.set(id, row);
    }
  });
  return [...seen.values()];
}

/**
 * The words an alert may show. Names and patient details cannot be recognised for certain, so nothing is filtered out of the text:
 * only words from these lists are ever taken from it. An unknown word is left out.
 */
const THINGS = ("전구 전등 조명 형광등 콘센트 전기 누전 정전 누수 배관 수도 수전 세면대 변기 싱크대 하수구 환풍기 에어컨 냉난방기 냉방 난방 히터 보일러 온도 습도 공기청정기 가습기 "
  + "출입문 자동문 문손잡이 손잡이 창문 유리 방충망 블라인드 커튼 벽지 페인트 천장 바닥 타일 엘리베이터 승강기 계단 주차장 주차 간판 안내판 게시판 표지판 현수막 배너 포스터 "
  + "침대 의자 책상 테이블 소파 캐비닛 서랍 선반 사물함 옷장 냉장고 정수기 전자레인지 세탁기 선풍기 청소기 텔레비전 TV 시계 휠체어 카트 "
  + "컴퓨터 PC 노트북 모니터 키보드 마우스 프린터 복합기 복사기 스캐너 토너 잉크 용지 전화기 인터넷 네트워크 와이파이 프로그램 소프트웨어 홈페이지 서버 케이블 "
  + "비품 소모품 사무용품 물품 청소 소독 방역 폐기물 쓰레기 세탁 린넨 유니폼 명찰 회의실 강당 차량 택배 우편 인쇄물 명함 문서 양식 서식 교육 행사 촬영 사진 영상 디자인 홍보 소화기 비상등 CCTV").split(" ");
const ACTIONS = "교체 수리 고장 파손 점검 설치 철거 이전 이동 구매 구입 지급 보충 제작 인쇄 수정 변경 추가 삭제 폐기 대여 반납 예약 지원 확인 연결 불량 막힘 소음 냄새 노후 작동 안됨 요청 신청 협조".split(" ");
const GROUPS = "시설 전산 구매 총무 홍보 미화 보안 안전 환경 설비 의료기기 영선 관리 유지보수 기타".split(" ");
/** One of these, a long number or an address: not even the listed words are taken from the request. */
const PRIVATE = /환자|보호자|주민|생년|진단|병명|질환|수술|시술|처방|투약|약물|검사결과|입원|퇴원|사망|부검|감염|격리|차트|등록번호|상담|민원|징계|급여|연봉|해고|퇴사|사직|휴직|채용|인사|고충|성희롱|폭행|사고|비밀번호|패스워드|계정|\d[\d\s().-]{2,}\d|@|https?:/i;
/** Listed words at the start of each word of the text, in order. "전구교체를" gives 전구 and 교체. */
function listed(text, words) {
  const long = [...words].sort((a, b) => b.length - a.length), out = [];
  for (const token of String(text ?? "").split(/[^\w가-힣]+/)) {
    if (/^\d{1,2}층/.test(token)) out.push(token.match(/^\d{1,2}층/)[0]);
    for (let rest = token.toLowerCase(), w; rest && (w = long.find(w => rest.startsWith(w.toLowerCase()))); rest = rest.slice(w.length)) out.push(w);
  }
  return out.filter((w, i) => out.indexOf(w) === i);
}
/** What the alert may say about a request: "시설 · 3층 전구 교체", only the category, or "" when neither is sure. */
function gist(cells, policy) {
  if (!policy.preview) return "";
  const cell = id => cells[FIELDS.findIndex(f => f.id === id)], own = policy.previewWords, title = cell("title"), kind = cell("category");
  const group = PRIVATE.test(kind) ? "" : listed(kind, [...GROUPS, ...THINGS, ...own]).slice(0, 2).join(" ");
  const words = PRIVATE.test(title) || PRIVATE.test(cell("detail")) ? [] : listed(title, [...THINGS, ...ACTIONS, ...own]).slice(0, 6);
  const about = words.some(w => THINGS.includes(w) || own.includes(w)) ? words.join(" ") : "";
  return [group, about].filter(Boolean).join(" · ").slice(0, 60);
}

const WHO = [2, 3, DATE]; // department, person, date
/** Another request number, or another department, person and date altogether: not an edit of the same request. */
const stranger = (a, b) => (a[0] && b[0] && a[0] !== b[0]) || (WHO.some(i => a[i] && b[i]) && !WHO.some(i => a[i] && a[i] === b[i]));
/**
 * For rows whose words are unknown: the request that stood in the same place at the last look, so the cell was not empty before.
 * Rows that are recognised show how far their neighbours have moved. `sorted` when the order itself changed and places say nothing.
 */
function places(live, rows, pair) {
  const found = [];
  let sorted = false;
  for (const gid of new Set([].concat(...rows.map(r => Object.keys(r.place))))) {
    const here = rows.filter(r => gid in r.place).sort((a, b) => a.place[gid] - b.place[gid]), was = new Map(live.filter(x => x.p && gid in x.p).map(x => [x.p[gid], x]));
    const shift = row => { const x = pair.get(row); return x && x.p && gid in x.p ? row.place[gid] - x.p[gid] : null; };
    const above = [], below = [];
    let last = -1, near = null;
    here.forEach((row, i) => {
      const by = shift(row);
      if (by != null) { near = by; if (row.place[gid] - by < last) sorted = true; last = row.place[gid] - by; }
      above[i] = near;
    });
    near = null;
    for (let i = here.length - 1; i >= 0; i--) { const by = shift(here[i]); if (by != null) near = by; below[i] = near; }
    here.forEach((row, i) => {
      if (pair.has(row)) return;
      for (const by of new Set([above[i] ?? below[i] ?? 0, below[i] ?? above[i] ?? 0])) {
        const x = was.get(row.place[gid] - by);
        if (x && !stranger(x.m, row.marks)) found.push({ row, x, like: x.m.filter((m, i) => m && m === row.marks[i]).length });
      }
    });
  }
  return { sorted, found: found.sort((a, b) => b.like - a.like) };
}

/**
 * Compares the sheet with what was known. A request is new when its title cell was empty at the last look and is filled now (#261).
 * Its words are looked for first, wherever they stand, so sorting and inserting rows change nothing. The place is used for the rest.
 * items: { i: id, m: marks, p: row by tab, a: first seen, s: read, d: done in the app, x: done in the sheet, g: gone since,
 *   u: urgent, n: alerts sent, t: next alert, e: edited }
 */
function compare(items, rows, now, policy, newId) {
  const first = !items, old = first ? [] : items.map(x => ({ ...x })), taken = new Set(), pair = new Map();
  const live = old.filter(x => !x.g), all = [...live, ...old.filter(x => x.g)];
  const bare = marks => marks.slice(1).join(".");
  const match = (list, name, fits) => {
    const groups = new Map();
    for (const x of list) if (!taken.has(x) && name(x.m)) groups.set(name(x.m), [...(groups.get(name(x.m)) ?? []), x]);
    for (const row of rows) {
      const found = !pair.has(row) && (groups.get(name(row.marks)) ?? []).find(x => !taken.has(x) && fits(x.m, row.marks));
      if (found) { pair.set(row, found); taken.add(found); }
    }
  };
  const same = (a, b) => a.filter((m, i) => i && m && m === b[i]).length;
  match(all, m => m.join("."), () => true);
  match(all, bare, () => true); // a running number changed because a row was inserted
  match(all, m => m[0], (a, b) => same(a, b) > 0);
  match(live, m => m[TITLE], (a, b) => !(a[0] && b[0]) && !(a[DATE] && b[DATE] && a[DATE] !== b[DATE])
    && same(a, b) * 2 >= a.filter((m, i) => i && m && b[i]).length);
  const { sorted, found } = places(live, rows, pair), copies = new Map();
  // Sorted and edited within the same minute, or saved by a version that kept no places: the same department, person and date.
  if (sorted || !live.some(x => x.p)) match(live, m => WHO.map(i => m[i]).filter(Boolean).join("."), (a, b) => !stranger(a, b));
  else for (const { row, x } of found) {
    if (pair.has(row) || copies.has(row)) continue;
    if (!taken.has(x)) { pair.set(row, x); taken.add(x); } else if (Object.keys(x.p).length > 1) copies.set(row, x);
  }

  const added = [], next = [];
  for (const row of rows) {
    let x = pair.get(row);
    if (!x && copies.has(row)) { // carried over to another month and then edited in one of the two
      const from = copies.get(row);
      x = { ...from, i: newId(), m: row.marks, e: now, s: from.s ?? now };
      delete x.g;
      old.push(x);
    } else if (!x) {
      x = { i: newId(), m: row.marks, a: now };
      if (first) x.s = now; // what was there before the start is not news
      else { x.t = policy.newAnytime || (row.urgent && policy.urgentAnytime) ? now : working(now, policy); added.push(x.i); }
      old.push(x);
    } else {
      if (x.m.join() !== row.marks.join()) { if (bare(x.m) !== bare(row.marks)) x.e = now; x.m = row.marks; }
      if (row.urgent && !x.u && x.t && policy.urgentAnytime) x.t = Math.min(x.t, now);
      delete x.g;
    }
    x.p = row.place;
    // Finished is as good as read: taking the mark away later is a change of an old request, not a new one.
    if (row.done) { x.x = 1; x.s = x.s ?? now + 1; } else delete x.x;
    if (row.urgent) x.u = 1; else delete x.u;
    row.id = x.i;
  }
  const here = new Set(rows.map(r => r.id));
  for (const x of old) {
    if (!here.has(x.i)) { delete x.p; if (x.g == null) x.g = now; }
    if (!x.g || now - x.g < DAY) next.push(x); // cut now, pasted back a minute later: still the same request
  }
  return { items: next, added, first };
}

/** The given time, or the next start of work. */
function working(at, policy) {
  for (let t = at, i = 0; i < 40; i++) {
    const local = new Date(t + KST), minute = local.getUTCHours() * 60 + local.getUTCMinutes();
    const open = policy.days.includes(local.getUTCDay()) && !policy.off.includes(local.toISOString().slice(0, 10));
    if (open && minute < policy.end) {
      if (minute >= policy.start) return t;
      return Math.floor((t + KST) / DAY) * DAY + policy.start * MIN - KST;
    }
    t = (Math.floor((t + KST) / DAY) + 1) * DAY - KST;
  }
  return at;
}

const waiting = x => !x.s && !x.d && !x.x && !x.g;
const limit = (x, policy) => (x.u ? policy.urgentMax : policy.max);
const due = (items, now, policy) => items.filter(x => waiting(x) && (x.n ?? 0) < limit(x, policy) && x.t <= now);
function sent(x, now, policy) {
  x.n = (x.n ?? 0) + 1;
  const t = now + (x.u ? policy.urgentEvery : policy.every) * MIN;
  x.t = x.u && policy.urgentAnytime ? t : working(t, policy);
}

/** One notification per request, or a single one when many arrive at once. */
function notices(list) {
  if (list.length > 3) return [{ k: list.some(x => x.u) ? "urgent" : list.some(x => !x.n) ? "new" : "again", n: list.length }];
  return list.map(x => ({ k: x.u ? "urgent" : x.n ? "again" : "new", r: x.i, n: 1, c: (x.n ?? 0) + 1 }));
}

/**
 * Project alerts that are still to be sent (#211). `done` holds the ids already sent. Quiet from 22:00 to 07:00: they wait for the morning.
 * Of several versions of one project only the newest is news.
 */
function freshNews(events, done, now) {
  const hour = new Date(now + KST).getUTCHours();
  if (hour >= 22 || hour < 7) return [];
  const id = /^[a-z0-9-]{1,80}$/, last = new Map();
  for (const e of events.filter(e => id.test(e.id) && id.test(e.project) && Date.parse(e.at) <= now && Date.parse(e.until) > now)) {
    const other = last.get(e.project);
    if (!other || Date.parse(other.at) < Date.parse(e.at)) last.set(e.project, e);
  }
  return [...last.values()].filter(e => !done.includes(e.id)).slice(0, 5);
}

/** What differs between two looks: requests that came, were edited, got or lost the finished mark, or left the sheet. Numbers only. */
function differences(before, after) {
  const was = new Map(before.map(x => [x.i, x])), out = { added: 0, edited: 0, marked: 0, gone: 0 };
  for (const x of after) {
    const old = was.get(x.i);
    if (!old || (old.g && !x.g)) out.added += x.g ? 0 : 1;
    else if (x.g) out.gone += old.g ? 0 : 1;
    else if (old.m.slice(1).join() !== x.m.slice(1).join()) out.edited++;
    else if (!!old.x !== !!x.x) out.marked++;
  }
  return out;
}
const differs = d => d.added + d.edited + d.marked + d.gone > 0;
/** The day whose 18:00 (Korea) was the last to pass. The full check of that day is due until it has succeeded once (#269). */
const auditDay = now => new Date(now + KST - 1080 * MIN).toISOString().slice(0, 10);

/** Every minute at work and every five minutes otherwise. Slows down before Google's daily limit (90 minutes) stops it. */
const turn = (now, policy, usedToday) => (working(now, policy) === now && usedToday < 60 * MIN) || Math.floor(now / MIN) % 5 === 0;

/**
 * One request in the shapes of docs/workspace.md: an entry for `requests` and a record for add(). Private until someone shares it.
 * The app has no private store yet, so nothing calls this. The test puts the result into the app's own model.
 */
function toWorkspace(x, now) {
  const cell = id => x.cells[FIELDS.findIndex(f => f.id === id)] || null, at = new Date(x.at).toISOString(), id = `sheet-${x.id}`;
  return {
    request: { id, title: cell("title"), from: cell("dept"), at, by: null, share: "private", summary: cell("detail") ?? "" },
    record: { id: `${id}-${x.state}`, title: cell("title"), place: cell("place"), origin: "request", request: id, share: "private",
      at: x.state === "new" ? at : new Date(now).toISOString(), by: null, stage: x.state === "done" ? "done" : "found",
      text: x.state === "done" ? "요청 처리 완료" : "협조 요청 접수" },
  };
}
