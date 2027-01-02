// Reads the exported workbook and compares it with the last look. No page and no connector here, so the tests run it as it is.
const squash = text => String(text ?? "").replace(/\s+/g, "");
const COLUMNS = { no: /^(no\.?|번호|연번|순번)$/i, date: /^(신청|요청|접수)(날짜|일)$/, dept: /^(신청|요청)부서$/, who: /^(신청자|요청자)$/, ext: /^내선/, kind: /카테고리|분류|유형|구분/, by: /^(처리|조치)?담당(자|부서)?$|^(처리|조치)자$/,
  title: /^(신청|요청)내용$/, status: /^처리(여부|상태|결과)$|^상태$/, note: /^비고$/ };
/** The month a tab is named after ("26년 12월", "2026년12월", and the slip "27월 1월") as one number, or 0. The same rule as rules.js of the request alert. */
function monthOf(name) {
  const m = squash(name).match(/^(\d{4}|\d\d)[년월](\d{1,2})월$/), month = m ? Number(m[2]) : 0;
  return month >= 1 && month <= 12 ? (Number(m[1]) % 100) * 12 + month : 0;
}
const monthName = n => `${Math.floor((n - 1) / 12)}년 ${((n - 1) % 12) + 1}월`;

/** The named parts of a zip file. Sizes come from the directory at the end, because Google writes them after the data. */
async function unzip(bytes, wanted) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), text = new TextDecoder(), out = {};
  let end = bytes.length - 22;
  while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error("시트 파일이 아니거나 중간에 끊겼습니다");
  for (let i = 0, at = v.getUint32(end + 16, true), n = v.getUint16(end + 10, true); i < n; i++) {
    const size = v.getUint32(at + 20, true), len = v.getUint16(at + 28, true), from = v.getUint32(at + 42, true), name = text.decode(bytes.subarray(at + 46, at + 46 + len));
    if (wanted(name)) {
      const start = from + 30 + v.getUint16(from + 26, true) + v.getUint16(from + 28, true), data = bytes.subarray(start, start + size);
      out[name] = v.getUint16(at + 10, true) === 0 ? text.decode(data) : await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).text();
    }
    at += 46 + len + v.getUint16(at + 30, true) + v.getUint16(at + 32, true);
  }
  return out;
}
const ENTITY = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const plain = xml => xml.replace(/&(#x?[\da-f]+|\w+);/gi, (all, e) => (e[0] === "#" ? String.fromCodePoint(e[1] === "x" ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENTITY[e] ?? all));
/** All text of a cell or shared string. Reading aids (rPh) are not part of it. */
const words = xml => [...xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, "").matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map(m => plain(m[1])).join("");
const attribute = (xml, name) => { const m = xml.match(new RegExp(`(?:^|\\s)${name}="([^"]*)"`)); return m ? plain(m[1]) : ""; };

/** The tabs named after a month, as rows of text. Other tabs are named but never unpacked: they are none of this page's business. */
async function readBook(bytes) {
  const book = await unzip(bytes, n => /^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml)$/.test(n));
  if (!book["xl/workbook.xml"]) throw new Error("시트 파일의 형식이 다릅니다");
  const target = new Map([...(book["xl/_rels/workbook.xml.rels"] ?? "").matchAll(/<Relationship\s([^>]*?)\/?>/g)].map(m => [attribute(m[1], "Id"), attribute(m[1], "Target").replace(/^\/?(xl\/)?/, "xl/")]));
  const tabs = [...book["xl/workbook.xml"].matchAll(/<sheet\s([^>]*?)\/?>/g)].map(m => ({ name: attribute(m[1], "name").trim(), part: target.get(attribute(m[1], "r:id")) }));
  const months = tabs.filter(t => monthOf(t.name)), parts = await unzip(bytes, n => months.some(t => t.part === n));
  const shared = [...(book["xl/sharedStrings.xml"] ?? "").matchAll(/<si>([\s\S]*?)<\/si>|<si\/>/g)].map(m => words(m[1] ?? ""));
  const column = ref => [...ref.replace(/\d/g, "")].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;
  return months.map(t => { const rows = []; for (const r of (parts[t.part] ?? "").matchAll(/<row\s([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const line = [], at = Number(attribute(r[1], "r")) || rows.length + 1; // empty rows may be left out of the file, and a request is found again by its row
    for (const [, head, body] of (r[2] ?? "").matchAll(/<c\s([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const kind = attribute(head, "t"), raw = ((body ?? "").match(/<v>([\s\S]*?)<\/v>/) ?? [])[1];
      line[column(attribute(head, "r"))] = kind === "inlineStr" ? words(body ?? "") : raw == null ? "" : kind === "s" ? shared[Number(raw)] ?? "" : kind === "" || kind === "n" ? Number(raw) : plain(raw);
    }
    rows[at - 1] = Array.from(line, c => c ?? "");
  } return { name: t.name, month: monthOf(t.name), rows: Array.from(rows, r => r ?? []) }; });
}

/** What was asked for, by words in the request. First match wins. A request without any of them stays with the sheet's own category. */
const GOODS = [["CCTV", /cctv/i], ["조명", /전구|전등|형광등|led|조명|불이 ?(하나|나|안|깜)|불 ?나갔/i], ["실링기·의료장비", /실링기|마취기|호출벨|콜벨|보행기|고압산소|석션|ct ?장비|의료장비/i], ["락커", /락커|라커|락카|사물함/],
  ["무전기·전화", /무전기|전화|내선|업무폰|핸드폰|휴대폰|발신|유심|kt\b/i], ["프린터", /프린터|프린트|토너(?!.*(아이크림|마스크팩))(?=.*(교체|블랙|잉크|구매))|복합기|스캐너|인쇄|잉크/], ["태블릿·서식", /태블릿|테블릿|패드에|동의서|서약서|차트.*(업|추가|수정|삭제)|업로드/],
  ["키보드·마우스", /키보드|마우스(?!피스)/], ["네트워크·NAS", /나스|nas\b|랜선|랜포트|네트워크|인터넷|와이파이|wifi/i], ["계정·인증", /인증서|비번|비밀번호|계정|지문|인증|로그인/], ["판촉물·화장품", /마스크팩|아이크림|선크림|토너|화장품|사은품|리쥬란|판촉|증정|손거울|쇼핑백/],
  ["누수·배관", /누수|배수|수전|세면대|변기|하수|물이 ?(새|떨|안)|수도/], ["PC·모니터", /컴퓨터|컴터|모니터|본체|노트북|\bpc\b|pc(가|를| )|crm|이지덴트|플래시스|plasys|프로그램|usb/i], ["전기", /콘센트|멀티탭|멀티텝|충전기|누전|전기/],
  ["음향·TV", /tv\b|티비|스피커|음악|노래|유튜브|셋탑/i], ["냉난방·가전", /에어컨|히터|냉난방|냉난반|선풍기|라디에이터|정수기|냉장고|세탁기|가습기|공기청정기/], ["가구·문", /의자|책상|테이블|문고리|문 ?고장|문이|문 ?작동|문 ?손잡이|커텐|커튼|경첩|휴지걸이|선반|서랍|쇼파|소파/],
  ["청소·환경", /청소|얼룩|도색|오염|냄새|벌레|방역|폐기/], ["자리·이동", /자리 ?배치|자리 ?이동|재배치|옮겨|이동/], ["비품", /디퓨[저져]|건전지|배터리|구매|주문|비품|환자복|홀더|용지/]];
const goodsOf = r => (GOODS.find(([, words]) => words.test(r.title)) ?? [r.kind ? `기타 (${r.kind})` : "기타"])[0];

const day = value => { // a date cell is a count of days since 1899-12-30
  if (typeof value !== "number") return String(value).trim();
  const d = new Date(Math.round((value - 25569) * 86400000));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
};
/** One tab's requests. The header stands on another row each month and may be repeated further down. A row counts once its request is filled in. */
function readTab(tab) {
  const heads = [];
  tab.rows.forEach((line, i) => {
    const names = line.map(squash), at = Object.fromEntries(Object.entries(COLUMNS).map(([id, name]) => [id, names.findIndex(n => name.test(n))]));
    if (at.title >= 0 && Object.values(at).filter(n => n >= 0).length >= 4) heads.push({ i, at });
  });
  if (!heads.length) return null;
  const out = [];
  tab.rows.forEach((line, i) => {
    if (heads.some(h => h.i === i)) return;
    const above = heads.filter(h => h.i < i).pop(), { at } = above ?? heads[0], cell = id => (at[id] < 0 ? "" : line[at[id]] ?? "");
    if (!squash(cell("title")) || (!above && typeof cell("date") !== "number")) return; // above the first header only a dated row is a request
    const r = Object.fromEntries(Object.keys(COLUMNS).map(id => [id, String(cell(id)).trim()]));
    out.push({ ...r, date: day(cell("date")), status: squash(r.status) || "미기재", month: tab.month, tab: tab.name, row: i + 1 });
  });
  return out;
}
/** All months as one list, newest first. A request carried over with the same date, department, person and words is one request. */
function collect(tabs) {
  const seen = new Map(), odd = [];
  for (const tab of [...tabs].sort((a, b) => b.month - a.month)) {
    const rows = readTab(tab), count = new Map();
    if (!rows) { odd.push(tab.name); continue; }
    for (const r of rows) {
      const name = JSON.stringify([r.date, r.dept, r.who, r.title].map(squash)), nth = (count.get(name) ?? 0) + 1, id = /\d\D+\d/.test(r.date) ? `${name}${nth}` : `${name}${nth}@${tab.month}`, same = seen.get(id);
      count.set(name, nth);
      if (!same) seen.set(id, { ...r, id, goods: goodsOf(r) });
      else { same.month = r.month; same.tab = r.tab; same.row = r.row; if (r.status === "완료") same.status = "완료"; } // counted in the month it was made
    }
  }
  const rows = [...seen.values()];
  return { rows, odd, months: [...new Set(tabs.map(t => t.month))].sort((a, b) => b - a) };
}

/** What the sheet's own words for the state mean. Words that are not known here are left to a person, never guessed. */
const STATES = [["wait", "신청중", /^(신청|접수|신규)(중|됨)?$/], ["doing", "진행", /^(진행|처리|작업|조치)중?$/], ["hold", "보류", /^(보류|대기)중?$/], ["done", "완료", /^완료$/], ["back", "반려", /^반려$/], ["ask", "확인 필요", /^/]];
const stateOf = r => STATES.find(([, , words]) => words.test(r.status))[0];
const isOpen = r => !["done", "back"].includes(stateOf(r));
/** Whole days in Korea since the request was written, or null when its date is not a date. The sheet has no due date to be late for. */
function waited(r, now) {
  const from = /^\d{4}-\d\d-\d\d$/.test(r.date) ? Date.parse(r.date) : NaN;
  return Number.isNaN(from) ? null : Math.max(0, Math.floor((now + 32400000) / 86400000) - from / 86400000);
}

/** Only short marks are kept between visits, never the words of a request. */
function mark(text) {
  let a = 0x811c9dc5, b = 0x1b873593;
  for (const c of text) { a = Math.imul(a ^ c.codePointAt(0), 0x01000193); b = Math.imul(b ^ c.codePointAt(0), 0x5bd1e995) ^ (b >>> 13); }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36);
}
const snapshot = rows => rows.map(r => [mark(r.id), mark(JSON.stringify([r.date, r.dept, r.who].map(squash))), mark(r.status), mark(r.note)]);
/** What happened since `old`: ids of new, edited, re-marked rows and the number of removed ones. */
function changes(old, rows) {
  if (!old) return { added: [], edited: [], marked: [], removed: 0 };
  const now = snapshot(rows), before = new Map(old.map(x => [x[0], x])), here = new Set(now.map(x => x[0])), left = old.filter(x => !here.has(x[0]));
  const out = { added: [], edited: [], marked: [], removed: 0 };
  now.forEach(([id, who, status, note], i) => {
    const was = before.get(id);
    if (was) { if (was[2] !== status) out.marked.push(rows[i].id); else if (was[3] !== note) out.edited.push(rows[i].id); return; }
    const from = left.findIndex(x => x[1] === who); // other words from the same person on the same day, while the earlier ones are gone
    if (from >= 0) { left.splice(from, 1); out.edited.push(rows[i].id); } else out.added.push(rows[i].id);
  });
  out.removed = left.length;
  return out;
}

/** The workbook in an answer of the Drive connector, wherever this viewer's Claude puts it. */
function bytesOf(result) {
  const found = [], look = x => { if (typeof x === "string") { if (x.startsWith("UEsD")) found.push(x); else if (x[0] === "{") try { look(JSON.parse(x)); } catch { /* not JSON */ } } else if (x && typeof x === "object") Object.values(x).forEach(look); };
  look(result);
  if (!found.length) throw new Error("Drive 연결의 답에 시트 파일이 없습니다");
  return Uint8Array.from(atob(found[0].replace(/\s/g, "")), c => c.charCodeAt(0));
}
const modifiedOf = result => { const m = JSON.stringify(result ?? "").match(/modifiedTime\\*"\s*:\s*\\*"([^"\\]+)/); return m ? m[1] : ""; };
/** Minutes between looks: 1 while the office works (weekdays 08:30-17:30 in Korea), 5 otherwise. The same hours as the request alert. */
function pause(now) {
  const d = new Date(now + 32400000), at = d.getUTCHours() * 60 + d.getUTCMinutes();
  return d.getUTCDay() % 6 && at >= 510 && at < 1050 ? 1 : 5;
}
if (typeof module !== "undefined") module.exports = { squash, readTab, monthOf, monthName, readBook, collect, goodsOf, STATES, stateOf, isOpen, waited, snapshot, changes, bytesOf, modifiedOf, pause };
