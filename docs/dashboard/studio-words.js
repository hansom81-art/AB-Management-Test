// Turns a spoken or typed sentence into numbers (#250). Only fixed rules: no AI, no cost, nothing leaves the phone.
// What is not understood is asked about. A guess would change something that the user did not name.
// Since #282 it follows a conversation: hesitation, "아니" in the middle, "나머지는 그대로", "조금 더", "색만 원래대로".
// That is still a list of rules. The screen says so and must not call it an AI.

import { colorName } from "./studio-color.js";

const COLOR = [["red", "빨간|빨강|빨갛|붉은|붉게|붉은색|적색|레드"], ["navy", "네이비|남색|군청"], ["cyan", "청록|시안색|하늘색|하늘빛"], ["orange", "주황|오렌지"],
  ["yellow", "노란|노랑|노랗|금색|골드"], ["green", "초록|녹색|그린"], ["blue", "파란|파랑|파랗|푸른|푸르|블루"], ["purple", "보라"], ["pink", "분홍|핑크"],
  ["black", "검은|검정|까만|까맣|검게|블랙"], ["white", "흰|하얀|하얗|하양|화이트"], ["gray", "회색|은색|그레이"],
  // Names of the other palettes (#300)
  ["#ffd8b8", "살구|피치"], ["#d9efb4", "연두"], ["#b8ead6", "민트"], ["#d7c8f2", "라벤더|라벤다"], ["#6e1423", "버건디|와인색|와인 색"], ["#8f3b12", "벽돌색"], ["#8a6a00", "겨자|머스터드"], ["#55601c", "올리브"],
  ["#2c1f6b", "인디고"], ["#7a1c4e", "자두|자주색"], ["#4e2c14", "갈색|브라운|밤색"], ["#fbf7ea", "아이보리"], ["#f3ead3", "크림"], ["#dccbb0", "베이지"], ["#b89b74", "모래색"], ["#8b7d70", "토프"], ["#5f4c3f", "모카"], ["#36393e", "차콜"], ["#1c1e21", "먹색"]];
const PALE = { red: "#f6b8b3", orange: "#ffd8b8", yellow: "#fdf1b0", green: "#bfe3c0", cyan: "#b5e6e8", blue: "#b9cdf5", navy: "#c3c6ea", purple: "#d7c8f2", pink: "#f8c8dc", gray: "#d9dce0" };
const DEEP = { red: "#6e1423", orange: "#8f3b12", yellow: "#8a6a00", green: "#0f4d2a", cyan: "#0b4f55", blue: "#0c2f6b", navy: "#0a1730", purple: "#45196b", pink: "#7a1c4e", gray: "#5c6066" };
const TONE = "(?:(파스텔(?: ?톤)?(?:의)?|연한|옅은)|(진한|짙은|딥|어두운)) ?"; // only right in front of a colour: "연한 파랑"
const DIGIT = { 영: 0, 공: 0, 일: 1, 이: 2, 삼: 3, 사: 4, 오: 5, 육: 6, 칠: 7, 팔: 8, 구: 9 }, NATIVE = { 한: 1, 두: 2, 세: 3, 네: 4, 다섯: 5, 여섯: 6, 일곱: 7, 여덟: 8, 아홉: 9, 열: 10, 스무: 20, 서른: 30 };
const UNIT = "픽셀|퍼센트|프로|포인트|배|칸|px|%";

// A HEX code as it is said or as the recogniser writes it: "샵 에프에프 팔팔공공", "색상 코드 FF 88 00", "#f80".
const LETTER = { 에이: "a", 비: "b", 삐: "b", 씨: "c", 시: "c", 디: "d", 에프: "f", 영: 0, 공: 0, 제로: 0, 일: 1, 삼: 3, 사: 4, 오: 5, 육: 6, 륙: 6, 칠: 7, 팔: 8, 구: 9 };
const LEAD = "(?:#|[샵샾]|헥[스사](?: ?코드)?|\\bhex(?: ?code)?|(?:색상|컬러|색) ?코드)(?:는|은|를|을)? ?", SPELLED = `(?:${Object.keys(LETTER).join("|")}|이|[0-9a-f])`;
/** { text } with every code as "#ff8800", or { ask }. "이" is both 2 and E, so it is asked about. */
export function codes(text, parts = []) {
  let ask = null;
  const six = "(?![0-9a-z])", long = code => `#${(code.length === 3 ? [...code].map(c => c + c).join("") : code).toLowerCase()}`;
  const out = text.replace(new RegExp(`${LEAD}([0-9a-f]{6}|[0-9a-f]{3}(?! ?${SPELLED}{1,3}(?![0-9a-z])(?! ?(?:${UNIT}))))${six}`, "gi"), (all, code) => long(code))
    .replace(new RegExp(`(?!#[0-9a-f]{6}${six})${LEAD}(${SPELLED}(?:[ -]?${SPELLED})+)(?=\\s|$|으로|로|[^가-힣0-9a-z])`, "gi"), (all, spelled) => {
      const code = spelled.match(new RegExp(SPELLED, "gi")).map(c => LETTER[c] ?? c).join("");
      if (code.includes("이")) ask = "‘이’가 숫자 2인지 글자 E인지 알 수 없습니다. HEX 칸에 직접 적어 주세요. 예: #E2E2E2";
      else if (![3, 6].includes(code.length)) ask = `HEX는 여섯 자리입니다. ${code.length}자리로 들었습니다: ${code.toUpperCase()}`;
      return ask ? all : long(code);
    })
    .replace(/(?<![#0-9a-z])(?=[0-9]*[a-f])[0-9a-f]{6}(?![0-9a-z])/gi, all => (parts.some(p => p.names.some(n => n.toLowerCase().split(/\s/).includes(all.toLowerCase()))) ? all : long(all)));
  return ask ? { ask } : { text: out };
}

/** "이십오 픽셀" becomes "25 픽셀". Only in front of a unit: 이 and 일 are also ordinary words. */
export function numbers(text) {
  return text.replace(new RegExp(`([영공일이삼사오육칠팔구십백천]+)( ?)(반 ?)?(?=${UNIT})`, "g"), (all, word, gap, half) => {
    let sum = 0, last = 0;
    for (const c of word) {
      const ten = { 십: 10, 백: 100, 천: 1000 }[c];
      if (ten) { sum += (last || 1) * ten; last = 0; } else last = last * 10 + DIGIT[c];
    }
    return ` ${sum + last + (half ? .5 : 0)} `;
  }).replace(new RegExp(`(열|스물|서른)? ?(다섯|여섯|일곱|여덟|아홉|한|두|세|네) ?(반 ?)?(?=${UNIT})`, "g"), (all, ten, word, half) => ` ${({ 열: 10, 스물: 20, 서른: 30 }[ten] ?? 0) + NATIVE[word] + (half ? .5 : 0)} `)
    .replace(new RegExp(`(열|스무|서른) ?(?=${UNIT})`, "g"), (all, word) => ` ${NATIVE[word]} `)
    .replace(/반 ?(?=픽셀|px)/g, " 0.5 ").replace(/반 ?으로(?= *(?:줄|작))/g, " 50 % 로 ");
}

// In this order. [setting, words, sign]. "up" and "down" words after a noun decide the sign.
const MORE = "늘|넓|높|키우|키워|올리|올려|더하|벌", LESS = "줄|좁|낮|빼|내리|내려|빼줘";
const ACTIONS = [
  { key: "space", noun: "글자 ?간격|글씨 ?간격|자간|간격" },
  { key: "margin", noun: "(위|아래|왼|오른)(?:쪽)? ?(?:의 )?(?:여백|간격)" },
  { key: "thick", noun: "굵기|두께", up: "굵|두껍|두꺼", down: "얇|가늘|가느" },
  { key: "light", noun: "밝기", up: "밝", down: "어둡|어두" },
  { key: "sat", noun: "진하기|채도", up: "진하|선명", down: "연하|흐리" },
  { key: "scale", noun: "크기|사이즈", up: "크게|키우|키워|키운|확대|커지", down: "작게|축소|작아지|줄이|줄여" },
  { key: "dy", noun: "세로 위치", up: "아래로|아래쪽으로|밑으로|내려|내리", down: "위로|위쪽으로|올려|올리" },
  { key: "dx", noun: "가로 위치", up: "오른쪽|우측", down: "왼쪽|좌측" },
];
const USUAL = { space: 6, margin: 10, thick: 2, scale: 10, light: 15, sat: 20, dx: 10, dy: 10 };
const FILLER = /^(더|좀|조금|조금만|약간|약간만|살짝만|살짝|많이|훨씬|아주|정도|만큼|만|색|색깔|색상|색으로|컬러|부분|쪽|것|거|그|이|저|지금|여기|거기|이거|그거|저거|이것|그것|아까|방금|이번|이번엔|이번에는|이제|요소|로고|전체적으로|그리고|또|다시|해|줘|주세요|해줘|해주세요|바꿔|바꿔줘|변경|수정해|고쳐|옮겨|이동|으로|로|을|를|은|는|이|가|의|에서)$/;
const START = { undo: /되돌|실행 ?취소|방금 (?:거|것)? ?취소|^취소/, redo: /다시 ?실행|되살/, compare: /비교/, reset: /처음(?:으로|부터)|원본으로|초기화|(?:전부|모두|전체|다) ?(?:취소|되돌|원래대로)/,
  approve: /^(?:이대로|이거|이걸로|이 ?시안)? ?(?:최종 ?)?(?:승인|확정|배포)/, save: /저장/ };

// --- Spoken Korean, brought into the plain order that the rules below read ---------------------------------------------------

const HEARD = [[/픽쎌|픽 셀|피셀|픽셀스/g, "픽셀"], [/퍼센(?!트)/g, "퍼센트"], [/글짜/g, "글자"], [/([가-힣])(?:주세여|주셔)/g, "$1주세요"]]; // how the recogniser writes some words
const PAUSE = /^(음+|어+|흠+|으+음*|아+|에+|저기|저기요|그러니까|그니까|뭐랄까|뭐지|뭐냐|뭐냐면|있잖아|있잖아요|글쎄|일단|막|그냥|아하|네|예|응|자)$/;
const TURN = /^(아니|아니다|아니야|아니요|아니오|아냐|아뇨|아니지|아니라|아니고|말고|정정)$/; // what follows replaces what came before
const STAY = /^(그대로|놔두고|놔둬|놔두|냅두고|냅둬|유지|유지하고|유지해|유지해줘|빼고|제외하고|제외)$/, LEAVE = /^(건드리지|건들지|바꾸지|손대지|만지지|변경하지)$/;
const AFTER = /^(두고|둬|둬줘|두|놔둬|놔두고|하고|해|해줘|해주세요|말고|말아줘|마|마세요|말아|주고|줘|주세요|있고|있게)$/, OTHERS = /^(나머지|다른|그외|이외|딴)/;
const BACK = /원래|원상|되돌|되돌려|복원|복구|원본으로|취소/, ALL = /(?:^|\s)(?:전부|모두|전체|다)(?=\s|$)/, STOPS = /(?<![로말니])고$|^그리고$|^,$/;
const NOUN = [["color", /^(색|색깔|색상|컬러|색감)/], ["thick", /^(굵기|두께)/], ["light", /^밝기/], ["sat", /^(진하기|채도)/], ["scale", /^(크기|사이즈)/], ["place", /^(위치|자리)/], ["space", /^(자간|간격)/]];
const WISH = ["amount", "color", "way", "noun", "back"];
const REVERSE = [["크|커", "작게"], ["작", "크게"], ["굵|두꺼|두껍", "얇게"], ["얇|가늘", "굵게"], ["밝", "어둡게"], ["어두|어둡", "밝게"], ["진하|진해", "연하게"], ["연하|연해|흐리|흐려", "진하게"],
  ["아래|내려|내리", "위로"], ["위로|위쪽|올라|올려|올리", "아래로"], ["왼쪽", "오른쪽으로"], ["오른쪽", "왼쪽으로"], ["넓", "좁게"], ["좁", "넓게"]];

const noun = token => NOUN.find(([, form]) => form.test(token))?.[0] ?? null;
function kind(token, parts) {
  if (mentioned(token, parts).hits.length) return "part";
  if (/^\d/.test(token)) return "amount";
  if (/^#[0-9a-f]{6}/i.test(token) || COLOR.some(([, w]) => new RegExp(`^(?:${w})`).test(token))) return "color";
  if (BACK.test(token)) return "back";
  if (noun(token)) return "noun";
  return ACTIONS.some(a => a.up && new RegExp(`^(?:${a.up}|${a.down})`).test(token)) || new RegExp(`^(?:${MORE}|${LESS})`).test(token) ? "way" : null;
}

/** The words, without hesitation and without words said twice. */
function words(sentence, parts) {
  let text = (codes(sentence.normalize("NFC"), parts).text ?? sentence).replace(/[.!?~…]+(?=\s|$)/g, " ").replace(/,/g, " , ").replace(/\s+/g, " ").trim();
  for (const [wrong, right] of HEARD) text = text.replace(wrong, right);
  for (const name of parts.flatMap(p => p.names).filter(n => /\s/.test(n)).sort((a, b) => b.length - a.length)) text = text.replace(new RegExp(escaped(name).replace(/\s+/g, "\\s*"), "gi"), name.replace(/\s+/g, ""));
  text = numbers(text).replace(/\s+/g, " ").replace(new RegExp(`(\\d) (?=${UNIT})`, "g"), "$1");
  for (const [stem, other] of REVERSE) text = text.replace(new RegExp(`(?:^|(?<=\\s))(?:너무|덜) ?(?:${stem})[가-힣]*(?: ?(?:갔|됐|간|된)[가-힣]*)?`, "g"), `조금 ${other}`);
  return text.trim().split(" ").filter((w, i, all) => w && !PAUSE.test(w) && w !== all[i - 1]);
}

/** "글자를 10픽셀 아니 5픽셀 아래로": the word after 아니 takes the place of the last word of its own kind. */
function corrected(tokens, parts) {
  for (let turns = 0; turns < 6; turns++) {
    const at = tokens.findLastIndex((t, i) => TURN.test(t) && !(i && /지$/.test(tokens[i - 1])));
    if (at < 0) return { tokens };
    let from = at + 1;
    while (from < tokens.length && (TURN.test(tokens[from]) || FILLER.test(tokens[from]) || /^(그게|그건|그거|취소하고|다시)$/.test(tokens[from]))) from++;
    let end = from;
    while (end < tokens.length && !STOPS.test(tokens[end])) end++;
    if (end < tokens.length && tokens[end] !== "," && tokens[end] !== "그리고") end++;
    const idle = t => TURN.test(t) || /^(그게|그건|그거|그)$/.test(t), before = tokens.slice(0, at), now = tokens.slice(from, end), after = tokens.slice(end), type = now.length ? kind(now[0], parts) : null;
    if (!type) return { ask: "‘아니’ 다음에 어떻게 바꿀지 알아듣지 못했습니다. 바꿀 내용을 처음부터 말씀해 주세요." };
    while (before.length && idle(before.at(-1))) before.pop(); // "아니 그게 아니라"
    let spot = before.findLastIndex(t => kind(t, parts) === type), tail = [];
    if (spot >= 0) { if (!now.slice(1).some(t => kind(t, parts) || STAY.test(t))) tail = before.slice(spot + 1); }
    else if (type === "part") { // "붉게 아니 글자를": the wish stays and gets its part
      spot = before.findLastIndex(t => STOPS.test(t)) + 1;
      if (now.length === 1) tail = before.slice(spot);
    } else { // another kind of wish for the same part
      spot = before.length;
      while (spot > 0 && kind(before[spot - 1], parts) !== "part" && !STOPS.test(before[spot - 1])) spot--;
    }
    tokens = [...before.slice(0, spot), ...now, ...tail, ...after];
  }
  return { ask: "고쳐 말씀하신 곳이 많아 알아듣지 못했습니다. 바꿀 내용만 다시 말씀해 주세요." };
}

/** Takes out what shall stay as it is, and remembers it: a wish against it is asked about. */
function kept(tokens, parts) {
  const stay = new Set();
  for (let at; (at = tokens.findIndex(t => STAY.test(t) || LEAVE.test(t))) >= 0;) {
    let end = at + 1, from = at, same = false;
    while (end < tokens.length && AFTER.test(tokens[end])) end++;
    let first = at;
    while (first > 0 && !STOPS.test(tokens[first - 1])) first--;
    const other = tokens.slice(first, at).findLastIndex(t => OTHERS.test(t));
    if (other >= 0) from = first + other;
    else {
      if (at > first && noun(tokens[at - 1])) { from = at - 1; same = true; } // "크기는 그대로 두고 색만": the part is still meant
      else {
        const named = tokens.slice(first, at).findLastIndex(t => kind(t, parts) === "part");
        if (named >= 0) {
          from = first + named;
          while (from > first && kind(tokens[from - 1], parts) === "part") from--;
          for (const t of tokens.slice(from, at)) for (const p of mentioned(t, parts).hits) stay.add(p.name);
        }
      }
    }
    tokens = [...tokens.slice(0, from), ...(from > 0 && end < tokens.length && !same ? [","] : []), ...tokens.slice(end)];
  }
  return { tokens, stay };
}

/** "조금 더", "한 번 더", "반대로", "너무 많이": counted from the change before. */
function again(tokens, last) {
  if (!tokens.length || !tokens.every(t => FILLER.test(t) || /^(더|덜|너무|많아|커|과해|심해|반대로|반대쪽으로|한번|한|번|똑같이|한번만|번만|그렇게|그만큼|만큼|갔어|됐어)$/.test(t))) return null;
  const has = form => tokens.some(t => form.test(t)), back = has(/^(덜|너무|과해|심해)$/), turn = has(/^반대/);
  if (!back && !turn && !has(/^(더|한번|번|번만|한번만|똑같이|그렇게|그만큼)$/)) return null;
  const steps = last?.changes?.filter(c => c.by) ?? [];
  if (!steps.length || steps.length !== last.changes.length) return { ask: "무엇을 더 바꿀지 말씀해 주세요. 예: 조금 더 크게, 5픽셀 더 아래로" };
  const by = turn ? -1 : (back ? -.5 : 1) * (has(/^(조금|좀|약간|살짝)만?$/) ? .5 : has(/^(많이|훨씬)$/) ? 2 : 1) * (back && has(/^(조금|좀|약간|살짝)만?$/) ? 2 : 1);
  const sized = (key, v) => { const unit = key === "thick" ? .5 : 1; return Math.sign(v) * Math.max(unit, Math.round(Math.abs(v) / unit) * unit); };
  return { changes: steps.map(c => ({ part: c.part, key: c.key, by: sized(c.key, c.by * by) })), ...(turn ? { revise: true } : {}) };
}

/** { commands: ["undo"], times } or { changes: [{part, key, by | to | restore}], revise } or { select } or { ask: "..." }.
 *  `chosen` is the part selected on the screen. `past` is { recipe, last: { text, changes, chosen } }: what the screen shows now and the
 *  sentence before this one. With `revise` this sentence corrects that one, so its change is taken back first. */
export function understand(sentence, parts, chosen = null, past = {}) {
  const plain = parts.map(p => ({ ...p, names: [...new Set(p.names.map(n => n.replace(/\s+/g, "")))] }));
  const code = codes(sentence.normalize("NFC"), parts);
  if (code.ask) return code;
  let tokens = words(sentence, parts), revise = false;
  if (!tokens.length) return { ask: "바꿀 내용을 말하거나 적어 주세요. 예: 글자를 10픽셀 아래로" };
  if (/제안|추천|어때|어떻게 생각|아이디어/.test(tokens.join(" "))) return { ask: "이 화면은 정해진 말만 알아듣고 디자인을 제안하지는 못합니다. 바꿀 부분과 방법을 말씀해 주세요. 예: 글자를 네이비로" };
  if (TURN.test(tokens[0]) || (FILLER.test(tokens[0]) && TURN.test(tokens[1] ?? ""))) { // "아니 5픽셀": corrects the sentence before
    const rest = tokens.slice(Math.max(0, tokens.findIndex(t => !TURN.test(t) && !FILLER.test(t)) >>> 0));
    if (rest.some(t => /^(취소|되돌)/.test(t)) && !rest.some(t => ["part", "noun"].includes(kind(t, plain)))) return { commands: ["undo"] };
    if (past.last) { tokens = [...words(past.last.text, parts), "아니", ...rest]; chosen = past.last.chosen; revise = true; }
    else tokens = rest;
    if (!rest.length) return { ask: "마지막 변경을 취소하려면 ‘되돌려’라고 말씀해 주세요." };
  }
  tokens = tokens.filter((t, i, all) => !(t === "," && i && all[i + 1] && kind(all[i - 1], plain) === "part" && kind(all[i + 1], plain) === "part")); // "수정, 띠 붉게"
  const fixed = corrected(tokens, plain);
  if (fixed.ask) return fixed;
  const more = again(fixed.tokens, past.last);
  if (more) return more;
  const { tokens: rest, stay } = kept(fixed.tokens, plain), said = rest.join(" ").replace(/^[ ,]+|[ ,]+$/g, "").replace(/(?: ,)+ /g, " , ");
  if (!said) return { ask: stay.size ? `${parts.filter(p => stay.has(p.name)).map(p => p.label).join(", ")} 부분은 그대로 둡니다. 바꿀 부분을 말씀해 주세요.` : "그대로 두었습니다. 바꿀 부분을 말씀해 주세요." };
  if (/(?:하지 ?마|하지 ?말|지 ?말)/.test(said)) return { ask: "하지 말라고 하신 것은 바꾸지 않습니다. 바꿀 부분만 말씀해 주세요. 말하지 않은 부분은 그대로 둡니다." };
  const found = plainly(said, plain, chosen, past.recipe ?? {});
  const against = found.changes?.find(c => stay.has(c.part));
  if (against) return { ask: `${parts.find(p => p.name === against.part).label} 부분은 그대로 두라고도 하셨습니다. 어느 쪽인지 다시 말씀해 주세요.` };
  return revise && found.changes ? { ...found, revise, text: fixed.tokens.join(" ") } : found;
}

/** What goes back to the original: "글자 색만 원래대로". The rest of the changes stays. */
function restored(clause, hits, part, parts, recipe) {
  const keys = clause.split(" ").map(noun).filter(Boolean).flatMap(k => (k === "place" ? ["dx", "dy"] : [k]));
  if (!hits.length && !keys.length) return null;
  let targets = hits;
  if (!targets.length) {
    const having = parts.filter(p => keys.some(k => recipe[p.name]?.[k] !== undefined));
    targets = part && having.includes(part) ? [part] : having.length === 1 ? having : [];
    if (!targets.length) return { ask: having.length ? `어느 부분을 원래대로 할까요? ${having.map(p => p.label).join(", ")}` : "그 값은 바꾼 적이 없습니다. 이미 원본 그대로입니다." };
  }
  return { targets, list: (keys.length ? keys : ["all"]).map(key => ({ key, restore: true })) };
}

function plainly(said, parts, chosen, recipe) {
  const bare = strip(said, parts), tokens = said.split(" ");
  const aimed = mentioned(said, parts).hits.length > 0 || tokens.some(noun), times = /(\d+|한|두|세|네|다섯|여섯|일곱|여덟|아홉|열) ?(?:번|단계|개)/.exec(said)?.[1];
  for (const [name, form] of Object.entries(START)) {
    if (!form.test(said) || (["undo", "reset"].includes(name) && aimed)) continue;
    if ((!/\d/.test(said) || name === "undo") && !COLOR.some(([, w]) => new RegExp(w).test(bare))) return { commands: [name], ...(name === "undo" && times ? { times: Math.min(40, NATIVE[times] ?? +times) } : {}) };
  }
  const changes = [];
  let part = parts.find(p => p.name === chosen) ?? null;
  for (const clause of said.split(/(?<![로말니])고(?=\s)|,|그리고|(?<=[가-힣])\s*(?:다음에|그다음)\s/).flatMap(c => apart(c.trim(), parts)).filter(Boolean)) {
    const { hits, rest } = mentioned(clause, parts);
    if (BACK.test(rest)) {
      const back = restored(rest, hits, part, parts, recipe);
      if (!back) return { ask: "무엇을 원래대로 할지 말씀해 주세요. 마지막 변경만이면 ‘되돌려’, 전부이면 ‘전부 원래대로’입니다." };
      if (back.ask) return back;
      for (const target of back.targets) for (const one of back.list) changes.push({ part: target.name, ...one });
      part = back.targets.at(-1);
      continue;
    }
    if (/배경|바탕/.test(rest)) return { ask: "바탕은 바꿀 수 없습니다. 바꿀 수 있는 부분: " + parts.map(p => p.label).join(", ") };
    const found = settings(rest);
    if (found.ask) return found;
    const odd = found.rest.match(/([가-힣A-Za-z]{1,})(?:을|를|은|는|만|의|이랑|이|가)(?=\s|$)/g)?.map(w => w.trim()).filter(w => !FILLER.test(w) && !FILLER.test(w.replace(/(?:이랑|[을를은는만의이가])$/, ""))) ?? [];
    if (odd.length) return { ask: `'${odd[0]}'이 어디인지 모르겠습니다. ${parts.length ? `바꿀 수 있는 부분: ${parts.map(p => p.label).join(", ")}` : "먼저 그림에서 고칠 곳을 지정해 주세요."}` };
    if (!parts.length) return { ask: "먼저 그림에서 고칠 곳을 지정해 주세요." };
    if (found.list.length && !hits.length && ALL.test(` ${rest}`)) return { ask: "한꺼번에 바꾸지 않습니다. 바꿀 부분을 나란히 말씀해 주세요. 예: " + parts.slice(0, 2).map(p => p.label).join(", ") + " 붉게" };
    const targets = hits.length ? hits : part ? [part] : [];
    if (!found.list.length) {
      if (hits.length) { part = hits.at(-1); if (!rest.split(" ").some(w => w && !FILLER.test(w)) && said === clause) return { select: part.name }; }
      return { ask: `'${clause}'에서 무엇을 바꿀지 알아듣지 못했습니다. 예: ${(hits[0] ?? parts[0]).label} 붉게, ${parts.at(-1).label} ${parts.at(-1).free ? "10퍼센트 작게" : "밝게"}` };
    }
    if (!targets.length) return { ask: "어느 부분인지 말하거나 그림에서 눌러 주세요: " + parts.map(p => p.label).join(", ") };
    for (const target of targets) for (const one of found.list) changes.push({ part: target.name, ...one });
    part = targets.at(-1);
  }
  return changes.length ? { changes } : { ask: "바꿀 내용을 찾지 못했습니다." };
}

const escaped = text => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
function mentioned(clause, parts) {
  const words = parts.flatMap(p => p.names.map(n => [n, p])).sort((a, b) => b[0].length - a[0].length), hits = [];
  let rest = clause;
  for (const [word, part] of words) {
    // "수정" is the crystal, but "수정해 줘" asks for an edit. "글자 간격" is a setting of the letters.
    // "원" and "별" are also parts of other words, so a name must begin a word and end with a particle or a space.
    const form = new RegExp(`(^|\\s|와|과|랑|하고)${escaped(word)}(?!해|하|할|본|안)(?=\\s|$|[을를은는이가만의도과와랑에]|부분|색)(?:을|를|은|는|이랑|이|가|만|의|도|과|와|랑)?`, "i");
    if (!form.test(rest)) continue;
    rest = rest.replace(form, (all, before) => `${before} ${/^글[자씨]$/.test(word) && /^ ?간격/.test(rest.slice(rest.search(form) + all.length)) ? "글자" : ""}`);
    if (!hits.includes(part)) hits.push(part);
  }
  return { hits: hits.sort((a, b) => parts.indexOf(a) - parts.indexOf(b)), rest: rest.replace(/\s+/g, " ").trim() };
}
/** "글자 크게 띠 붉게" is two wishes: a part named after a finished wish begins the next one. */
function apart(clause, parts) {
  const words = clause.split(" ");
  for (let i = 1; i < words.length; i++) {
    const before = words.slice(0, i).join(" "), after = words.slice(i).join(" "), first = mentioned(before, parts);
    if (first.hits.length && settings(first.rest).list?.length && mentioned(words[i], parts).hits.length && settings(mentioned(after, parts).rest).list?.length) return [before, ...apart(after, parts)];
  }
  return [clause];
}
const strip = (text, parts) => mentioned(text, parts).rest;

function settings(text) {
  const list = [], few = /조금|살짝|약간|좀(?=\s)/.test(text) ? .5 : /많이|훨씬|확(?=\s)/.test(text) ? 2 : 1;
  let rest = text;
  const code = rest.match(/#[0-9a-f]{6}/i);
  if (code) { list.push({ key: "color", to: code[0].toLowerCase() }); rest = rest.replace(code[0], " "); }
  else {
    const seen = COLOR.flatMap(([name, w]) => [...rest.matchAll(new RegExp(`(?:${TONE})?(?:${w})[가-힣]*`, "g"))].map(m => [m.index, (m[1] ? PALE[name] : m[2] ? DEEP[name] : null) ?? name, m[0]])).sort((a, b) => a[0] - b[0]);
    if (seen.length) { list.push({ key: "color", to: seen.at(-1)[1] }); for (const [, , word] of seen) rest = rest.replace(word, " "); } // "파란 것을 붉게": the last one is the wish
  }
  const amounts = [...rest.matchAll(new RegExp(`(\\d+(?:\\.\\d+)?) *(${UNIT})? *(으로|로)?`, "g"))].map(m => ({ at: m.index, value: +m[1], unit: m[2] ?? "", to: Boolean(m[3]), text: m[0], used: false }));
  let left = rest;
  for (const { key, noun, up, down } of ACTIONS) {
    const named = new RegExp(noun).exec(left), way = up && new RegExp(`(${up})|(${down})`).exec(left);
    if (!named && !way) continue;
    let sign = way ? (way[1] ? 1 : -1) : 0;
    if (named) {
      const after = left.slice(named.index + named[0].length), turn = new RegExp(`(${MORE})|(${LESS})`).exec(after);
      if (turn) sign = turn[1] ? 1 : -1;
    }
    const place = way && !named ? way.index : named.index;
    const amount = amounts.filter(a => !a.used).sort((a, b) => Math.abs(a.at - place) - Math.abs(b.at - place))[0] ?? null;
    if (amount) amount.used = true;
    if (!sign && !amount) return { ask: `${noun.split("|")[0].replace(/[^가-힣 ]/g, "")}을 얼마나 바꿀지 말씀해 주세요.` };
    let one = { key, by: (sign || 1) * (amount?.value ?? USUAL[key] * few) };
    if (key === "scale") {
      if (amount?.unit === "배") one = sign < 0 ? { ask: 1 } : { key, to: Math.round(amount.value * 100) };
      else if (amount?.unit === "픽셀" || amount?.unit === "px") return { ask: "크기는 퍼센트로 말씀해 주세요. 예: 10퍼센트 작게" };
      else if (amount?.to) one = { key, to: amount.value };
      if (one.ask) return { ask: "크기는 퍼센트로 말씀해 주세요. 예: 50퍼센트로" };
    } else if (amount && ["%", "퍼센트", "프로"].includes(amount.unit) && !["light", "sat"].includes(key)) return { ask: "위치, 굵기, 간격은 픽셀로 말씀해 주세요. 예: 10픽셀" };
    else if (amount?.to && !sign) one = { key, to: amount.value };
    if (key === "margin") one = { key: "위아래".includes(named[1]) ? "dy" : "dx", by: one.by * ({ 위: 1, 아래: -1, 왼: 1, 오른: -1 })[named[1]] };
    if (key === "thick" && one.by) one.by = Math.round(one.by * 2) / 2; else if (one.by) one.by = Math.round(one.by);
    list.push(one);
    if (named) left = left.replace(named[0], " ");
    left = left.replace(new RegExp(`(?:${[up, down, named && MORE, named && LESS].filter(Boolean).join("|")})[가-힣]*`), " ");
  }
  if (amounts.some(a => !a.used)) return { ask: `'${amounts.find(a => !a.used).text.trim()}'이 무엇의 수치인지 알아듣지 못했습니다. 예: 글자를 10픽셀 아래로` };
  for (const a of amounts) left = left.replace(a.text.trim(), " ");
  return { list, rest: left };
}

/** The new numbers. A relative change of size counts from the size it has now. */
export function apply(recipe, changes) {
  const next = structuredClone(recipe);
  for (const { part, key, by, to, restore } of changes) {
    if (restore) { if (key === "all") delete next[part]; else if (next[part]) delete next[part][key]; continue; }
    const set = next[part] ??= {};
    if (to !== undefined) set[key] = to;
    else if (key === "scale") set.scale = Math.round((set.scale ?? 100) * (1 + by / 100));
    else set[key] = (set[key] ?? 0) + by;
  }
  return next;
}

/** In words, for the screen and for the approval. */
export function describe(recipe, parts) {
  const word = { light: v => `밝기 ${plus(v)}%`, sat: v => `진하기 ${plus(v)}%`, thick: v => `굵기 ${plus(v)}px`, scale: v => `크기 ${v}%`, space: v => `글자 간격 ${plus(v)}px`,
    dx: v => `${v > 0 ? "오른쪽" : "왼쪽"}으로 ${Math.abs(v)}px`, dy: v => `${v > 0 ? "아래" : "위"}로 ${Math.abs(v)}px`, color: v => `색 ${colorName(v)}` };
  return parts.filter(p => recipe[p.name]).map(p => `${p.label}: ${Object.entries(recipe[p.name]).map(([k, v]) => word[k](v)).join(", ")}`);
}
const plus = v => (v > 0 ? `+${v}` : String(v));
