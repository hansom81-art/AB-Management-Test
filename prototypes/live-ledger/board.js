// What the board shows (#402): what is still open, how often the same came before, and what solved it then. Comes after core.js and uses it. No page here, so the tests run it as it is.
if (typeof module !== "undefined") Object.assign(globalThis, require("./core.js"));
/** Kinds of request that come back. The first match wins, so the narrow ones stand first. */
const TOPICS = [
  ["락커 봉", /(락커|라커|락카).*봉 ?(요청|설치|이 ?없)/], ["락커 잠금", /(락커|라커|락카|라거)(?! 설치|.*(번호판|앞판 ?\d+개 주문))/],
  ["수납장 문", /아래 장 문|수납장.*(경첩|고장)/], ["문 고장", /문 ?고장|문 ?수리|문 ?작동|문고리|문 ?손잡이|번방.*잠금장치/], ["업무폰", /업무폰(?! 배터리)|공기계/],
  ["배달앱 승인", /배달의? ?민족|배민|쿠팡이츠/], ["카드 단말기", /단말기/], ["CCTV", /cctv/i], ["무전기", /무전기/],
  ["발신번호", /발신/], ["전화기", /전화기|내선전화|전화 ?연결|전화선/], ["인증서", /인증서/], ["윈도우 인증", /(?<!증)정품|window|윈도우/i],
  ["실링기", /실링기/], ["프린터", /프린터|프린트|스캐너|스캔|복합기|잉크|토너.*(교체|블랙)/], ["서식 업로드", /태블릿.*(업|추가|삭제|수정|차트)|테블릿에|동의서|서약서|차트.*(업데이트|추가|삭제)|업로드/],
  ["의자", /의자(?!.*불)/], ["키보드·마우스", /키보드|마우스(?!피스)/], ["NAS", /나스|nas(?![a-z])/i], ["조명", /전구|전등|형광등|led|조명|할로겐|불이? ?(하나|나|안|깜|계속)/i],
  ["노래·음향", /노래|음악|스피커/], ["누수·배수", /누수|배수|물이? ?(새|떨|안)|수전|세면대|악취/], ["모니터", /모니터/], ["PC", /컴퓨터|컴터|본체|노트북|pc/i],
  ["에어컨·난방", /에어컨|히터|냉난방|냉난반|라디에이터/], ["환자복", /환자복/], ["디퓨저", /디퓨[저져]/],
  ["마스크팩", /마스크팩/], ["화장품", /아이크림|선크림|토너|리쥬란|화장품/], ["계정·비밀번호", /비번|비밀번호|계정/], ["정수기", /정수기/],
];
const topicOf = title => (TOPICS.find(([, words]) => words.test(title)) ?? [""])[0];

const neat = s => String(s ?? "").replace(/\s+/g, " ").trim();
const deptName = s => neat(s).replace(/^cs(팀)?$/i, "CS팀").replace("헤외", "해외");
const whoName = s => neat(s).replace(/([가-힣])\s*((?:국내|부)?총괄|팀장|부장|과장|실장|원장|주임|사원)$/, "$1 $2");
/** The sheet's remark without the mark that a request was carried over. */
const remark = s => String(s ?? "").replace(/^\s*\d+월 이월\s*(\([^)]*\))?\s*·?\s*/, "").trim();
const closed = r => /^(완료|반려)$/.test(r.status);

/** Every request once, newest first. `open` are those still to be handled, `stale` the number left unmarked in older months. */
function board(tabs, today) {
  const seen = new Map(), odd = [], months = [...new Set(tabs.map(t => t.month))].sort((a, b) => b - a);
  for (const tab of [...tabs].sort((a, b) => b.month - a.month)) {
    const rows = readTab(tab), count = new Map();
    if (!rows) { odd.push(tab.name); continue; }
    for (const r of rows) {
      // 2027-12-31 written at the turn of the year means 2026-12-31
      const ahead = /^\d{4}-\d\d-\d\d$/.test(r.date) && Date.parse(r.date) - Date.parse(today) > 30 * 864e5;
      const date = ahead ? `${r.date.slice(0, 4) - 1}${r.date.slice(4)}` : r.date;
      const dept = deptName(r.dept), key = JSON.stringify([date, dept, squash(r.who), squash(r.title)]), nth = (count.get(key) ?? 0) + 1, same = seen.get(key + nth);
      count.set(key, nth);
      if (same) { if (r.status === "완료" && !closed(same)) same.status = "완료"; if (!same.note) same.note = remark(r.note); continue; }
      seen.set(key + nth, { date, dept, who: whoName(r.who), ext: r.ext, kind: r.kind, title: neat(r.title), status: r.status, note: remark(r.note), month: r.month, moved: /^이월/.test(r.note.trim()), topic: topicOf(r.title) });
    }
  }
  const all = [...seen.values()].filter(r => !(r.moved && !closed(r))).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  const left = all.filter(r => !closed(r)), recent = r => r.month >= (months[1] ?? months[0]);
  return { all, odd, open: left.filter(recent), stale: left.filter(r => !recent(r)).length };
}

const pairs = s => { const t = s.replace(/[^가-힣a-z]/gi, "").toLowerCase(), out = new Set(); for (let i = 0; i < t.length - 1; i++) out.add(t.slice(i, i + 2)); return out; };
const alike = (a, b) => { const x = pairs(a), y = pairs(b), n = [...x].filter(p => y.has(p)).length; return n / (x.size + y.size - n || 1); };
/** Earlier requests of the same kind. Without a known kind, those with half of the same words. */
const pastOf = (r, all) => all.filter(o => o !== r && o.date <= r.date && closed(o) && (r.topic ? o.topic === r.topic : !o.topic && alike(o.title, r.title) >= 0.5));

const PHONE = /(?<![\d-])(?:0\d{1,3}[- ]?\d{3,4}[- ]?\d{4}|1[568]\d\d-\d{4})(?![\d-])/g;
const SECRET = /(비번|비밀번호|마스터 ?번호|아이디|패스워드|password|pw|id)\s*[:：]\s*([\w@.!#*-]+)/gi;
const LABELS = [["비밀번호", s => /비번 ?[:：]|비밀번호 ?[:：]|마스터 ?번호 ?[:：]|아이디 ?[:：]|복구/.test(s)], ["연락처", s => s.search(PHONE) >= 0 || /업체|연락|측에/.test(s)], ["비용", s => /\d ?(원|만)|비용|단가/.test(s)]];
const EMPTY = /^(처리 ?)?(수리|교체|분출|구매|주문|전달|설치|반영|업로드|업데이트|갱신|점검)?\s*(처리 ?)?(및 ?신청)?(완료|이상 ?없음|예정)?(되었습니다|했음)?[\s.]*$|^이월|분출 ?(완료|예정)|^\d+\/\d+.{0,8}(분출|완료)/;
/** What the remarks of earlier requests say about solving this one, in their own words: [label, text, "11/11"]. */
function tipsOf(past) {
  const out = [], had = new Set();
  for (const r of past) for (const raw of r.note.split(/\n|특이사항|<|>|#|(?<=니다\.)\s/)) {
    const s = neat(raw).replace(/^[\s:：.,\-]+|[\s,]+$/g, ""), key = squash(s);
    if (s.length < 5 || EMPTY.test(s) || had.has(key)) continue;
    had.add(key);
    out.push([r.status === "반려" ? "반려 이유" : (LABELS.find(([, is]) => is(s)) ?? ["지난 조치"])[0], s, r.date]);
  }
  const order = ["연락처", "비밀번호", "반려 이유", "지난 조치", "비용"];
  return order.flatMap(l => out.filter(t => t[0] === l).slice(0, l === "지난 조치" ? 3 : 2));
}
if (typeof module !== "undefined") module.exports = { board, topicOf, pastOf, tipsOf, PHONE, SECRET };
