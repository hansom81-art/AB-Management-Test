// Turns a spoken or typed sentence into numbers (#250). Only fixed rules: no AI, no cost, nothing leaves the phone.
// What is not understood is asked about. A guess would change something that the user did not name.

const COLOR = [["red", "빨간|빨강|빨갛|붉은|붉게|붉은색|적색|레드"], ["navy", "네이비|남색|군청"], ["cyan", "청록|시안색|하늘색|하늘빛"], ["orange", "주황|오렌지"],
  ["yellow", "노란|노랑|노랗|금색|골드"], ["green", "초록|녹색|그린"], ["blue", "파란|파랑|파랗|푸른|푸르|블루"], ["purple", "보라"], ["pink", "분홍|핑크"],
  ["black", "검은|검정|까만|까맣|검게|블랙"], ["white", "흰|하얀|하얗|하양|화이트"], ["gray", "회색|은색|그레이"]];
export const COLOR_NAME = { red: "빨강", navy: "네이비", cyan: "청록", orange: "주황", yellow: "노랑", green: "초록", blue: "파랑", purple: "보라", pink: "분홍", black: "검정", white: "흰색", gray: "회색" };
const DIGIT = { 영: 0, 공: 0, 일: 1, 이: 2, 삼: 3, 사: 4, 오: 5, 육: 6, 칠: 7, 팔: 8, 구: 9 }, NATIVE = { 한: 1, 두: 2, 세: 3, 네: 4, 다섯: 5, 여섯: 6, 일곱: 7, 여덟: 8, 아홉: 9, 열: 10 };
const UNIT = "픽셀|퍼센트|프로|포인트|배|칸|px|%";

/** "이십오 픽셀" becomes "25 픽셀". Only in front of a unit: 이 and 일 are also ordinary words. */
export function numbers(text) {
  return text.replace(new RegExp(`([영공일이삼사오육칠팔구십백천]+)( ?)(반 ?)?(?=${UNIT})`, "g"), (all, word, gap, half) => {
    let sum = 0, last = 0;
    for (const c of word) {
      const ten = { 십: 10, 백: 100, 천: 1000 }[c];
      if (ten) { sum += (last || 1) * ten; last = 0; } else last = last * 10 + DIGIT[c];
    }
    return ` ${sum + last + (half ? .5 : 0)} `;
  }).replace(new RegExp(`(다섯|여섯|일곱|여덟|아홉|한|두|세|네|열) ?(반 ?)?(?=${UNIT})`, "g"), (all, word, half) => ` ${NATIVE[word] + (half ? .5 : 0)} `)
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
const FILLER = /^(더|좀|조금|약간|살짝|많이|훨씬|아주|정도|만큼|만|색|색깔|색상|색으로|컬러|부분|쪽|것|거|그|이|저|지금|여기|요소|로고|전체적으로|그리고|또|다시|해|줘|주세요|해줘|해주세요|바꿔|바꿔줘|변경|수정해|고쳐|옮겨|이동|으로|로|을|를|은|는|이|가|의|에서)$/;
const START = { undo: /되돌|실행 ?취소|방금 (?:거|것)? ?취소|^취소/, redo: /다시 ?실행|되살/, compare: /비교/, reset: /처음(?:으로|부터)|원본으로|초기화|전부 ?취소/,
  approve: /^(?:이대로|이거|이걸로|이 ?시안)? ?(?:최종 ?)?(?:승인|확정|배포)/, save: /저장/ };

/** { commands: ["undo"] } or { changes: [{part, key, by | to}] } or { ask: "..." }. `chosen` is the part selected on the screen. */
export function understand(sentence, parts, chosen = null) {
  const said = numbers(sentence.normalize("NFC").replace(/[.!?~]+(?=\s|$)/g, " ").replace(/\s+/g, " ").trim());
  if (!said) return { ask: "바꿀 내용을 말하거나 적어 주세요. 예: 글자를 10픽셀 아래로" };
  if (/(?:하지 ?마|지 ?말|말고|빼고|제외)/.test(said)) return { ask: "바꾸지 않을 부분 대신 바꿀 부분만 말씀해 주세요. 말하지 않은 부분은 그대로 둡니다." };
  const bare = strip(said, parts);
  for (const [name, form] of Object.entries(START)) if (form.test(said) && (!/\d/.test(said) || name === "undo") && !COLOR.some(([, w]) => new RegExp(w).test(bare))) return { commands: [name] };
  const changes = [];
  let part = parts.find(p => p.name === chosen) ?? null;
  for (const clause of said.split(/(?<!로)고(?=\s)|,|그리고|(?<=[가-힣])\s*(?:다음에|그다음)\s/).flatMap(c => apart(c.trim(), parts)).filter(Boolean)) {
    const { hits, rest } = mentioned(clause, parts);
    if (/그대로|유지/.test(clause)) continue;
    if (/배경|바탕/.test(rest)) return { ask: "바탕은 바꿀 수 없습니다. 바꿀 수 있는 부분: " + parts.map(p => p.label).join(", ") };
    const found = settings(rest);
    if (found.ask) return found;
    const odd = found.rest.match(/([가-힣A-Za-z]{1,})(?:을|를|은|는|만|의|이랑|이|가)(?=\s|$)/g)?.map(w => w.trim()).filter(w => !FILLER.test(w) && !FILLER.test(w.replace(/(?:이랑|[을를은는만의이가])$/, ""))) ?? [];
    if (odd.length) return { ask: `'${odd[0]}'이 어디인지 모르겠습니다. 바꿀 수 있는 부분: ${parts.map(p => p.label).join(", ")}` };
    const targets = hits.length ? hits : part ? [part] : [];
    if (!found.list.length) {
      if (hits.length) { part = hits.at(-1); if (!rest.split(" ").some(w => w && !FILLER.test(w)) && said === clause) return { select: part.name }; }
      return { ask: `'${clause}'에서 무엇을 바꿀지 알아듣지 못했습니다. 예: ${(hits[0] ?? parts[0]).label} 붉게, ${parts.at(-1).label} 10퍼센트 작게` };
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
    const seen = COLOR.flatMap(([name, w]) => [...rest.matchAll(new RegExp(`(?:${w})[가-힣]*`, "g"))].map(m => [m.index, name, m[0]])).sort((a, b) => a[0] - b[0]);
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
  for (const { part, key, by, to } of changes) {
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
    dx: v => `${v > 0 ? "오른쪽" : "왼쪽"}으로 ${Math.abs(v)}px`, dy: v => `${v > 0 ? "아래" : "위"}로 ${Math.abs(v)}px`, color: v => `색 ${COLOR_NAME[v] ?? v}` };
  return parts.filter(p => recipe[p.name]).map(p => `${p.label}: ${Object.entries(recipe[p.name]).map(([k, v]) => word[k](v)).join(", ")}`);
}
const plus = v => (v > 0 ? `+${v}` : String(v));
