// DESIGN STUDIO (#250): the sentences, the numbers and the pixels. No browser, no network.
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import zlib from "node:zlib";
import { clean, decode, digest, encode, finish, follow, guard, mark, open, outline, render, sketch } from "../docs/dashboard/studio-engine.js";
import { apply, codes, describe, understand } from "../docs/dashboard/studio-words.js";
import { PALETTES, colorName, fromHsv, hexOf, isColor, readHex, toHsv, toRgb } from "../docs/dashboard/studio-color.js";

const root = new URL("../", import.meta.url), book = JSON.parse(fs.readFileSync(new URL("design/regions.json", root), "utf8"));
const items = JSON.parse(fs.readFileSync(new URL("design/approved.json", root), "utf8"));
const load = async name => decode(fs.readFileSync(new URL(name, root)));

/** White ground; a navy bar, a cyan square and two red strokes of a "word". One pixel of noise each. */
function drawn(step = 3) {
  const width = 200, height = 120, data = new Uint8Array(width * height * step).fill(255);
  const fill = (x0, y0, x1, y1, c) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) for (let k = 0; k < 3; k++) data[(y * width + x) * step + k] = c[k]; };
  fill(20, 20, 120, 30, [0, 16, 58]); fill(150, 60, 180, 90, [0, 188, 212]); fill(20, 80, 30, 100, [200, 0, 0]); fill(40, 80, 50, 100, [200, 0, 0]);
  data[(5 * width + 5) * step] = 254;
  return { width, height, step, data };
}
const entry = { size: [200, 120], ground: [255, 255, 255], regions: {}, islands: { bar: { names: ["막대"], box: [10, 10, 130, 40] },
  square: { names: ["네모", "사각형"], box: [140, 50, 190, 100] }, word: { names: ["글자"], box: [10, 70, 60, 110] } } };
const at = (p, x, y) => [...p.data.subarray((y * p.width + x) * p.step, (y * p.width + x) * p.step + 3)];

test("a sentence becomes the change that was said, and nothing else", () => {
  const nexus = Object.entries({ crystal: ["수정", "크리스털", "가운데"], ring: ["띠", "고리"], symbol: ["심벌", "별"], wordmark: ["글자", "글씨", "NEXUS"] }).map(([name, names]) => ({ name, label: names[0], names }));
  const one = (part, key, more) => ({ changes: [{ part, key, ...more }] });
  for (const [said, meant] of [
    ["가운데 수정만 붉게", one("crystal", "color", { to: "red" })],
    ["가운데 수정만 더 붉게 해 줘.", one("crystal", "color", { to: "red" })],
    ["파란 수정을 붉게", one("crystal", "color", { to: "red" })],
    ["글자 색을 #FF8800으로", one("wordmark", "color", { to: "#ff8800" })],
    ["로고 글자를 네이비로", one("wordmark", "color", { to: "navy" })],
    ["글자를 십 픽셀 아래로 내려줘", one("wordmark", "dy", { by: 10 })],
    ["별 왼쪽으로 세 픽셀", one("symbol", "dx", { by: -3 })],
    ["글자 굵기 2픽셀 줄여줘", one("wordmark", "thick", { by: -2 })],
    ["글자 조금 굵게", one("wordmark", "thick", { by: 1 })],
    ["글자 간격 6픽셀 넓혀줘", one("wordmark", "space", { by: 6 })],
    ["심벌 크기 90퍼센트로", one("symbol", "scale", { to: 90 })],
    ["글자를 반으로 줄여줘", one("wordmark", "scale", { to: 50 })],
    ["글자 위 여백 20픽셀 늘려줘", one("wordmark", "dy", { by: 20 })],
    ["띠는 그대로 두고 수정만 보라색으로", one("crystal", "color", { to: "purple" })],
    ["수정", { select: "crystal" }], ["되돌려줘", { commands: ["undo"] }], ["다시 실행", { commands: ["redo"] }], ["원본과 비교해 줘", { commands: ["compare"] }],
    ["버전 저장해줘", { commands: ["save"] }], ["이대로 승인", { commands: ["approve"] }],
  ]) assert.deepEqual(understand(said, nexus), meant, said);
  assert.deepEqual(understand("수정은 붉게 하고 글자는 10퍼센트 작게 해줘", nexus).changes, [{ part: "crystal", key: "color", to: "red" }, { part: "wordmark", key: "scale", by: -10 }]);
  assert.deepEqual(understand("글자 크게 띠 붉게", nexus).changes, [{ part: "wordmark", key: "scale", by: 10 }, { part: "ring", key: "color", to: "red" }]);
  assert.deepEqual(understand("글자 오른쪽으로 이십오 픽셀 옮기고 이 픽셀 굵게", nexus).changes, [{ part: "wordmark", key: "dx", by: 25 }, { part: "wordmark", key: "thick", by: 2 }]);
  assert.deepEqual(understand("조금 더 크게", nexus, "wordmark"), one("wordmark", "scale", { by: 5 }));
  // What is not clear changes nothing, even while a part is selected.
  for (const said of ["", "붉게", "날개를 붉게", "글자 10픽셀", "배경을 검게", "글자를 옆으로 옮겨", "글자 10픽셀 크게", "더 예쁘게", "글자 크게 하지 마"]) assert.ok(understand(said, nexus).ask, said);
  assert.ok(understand("날개를 붉게", nexus, "crystal").ask);
});

/** Sentences as people say them (#282): "part.key+10", "=red", "!" goes back to the original. "?" asks and changes nothing. */
test("spoken Korean: hesitation, corrections, what shall stay, and what refers to the sentence before", () => {
  const nexus = Object.entries({ crystal: ["수정", "크리스털", "가운데"], ring: ["띠", "고리"], symbol: ["심벌", "별"], wordmark: ["글자", "글씨", "NEXUS"], area1: ["영역 1", "1번 영역"] }).map(([name, names]) => ({ name, label: names[0], names }));
  const recipe = { wordmark: { dy: 10, scale: 90, color: "red" }, crystal: { color: "red" } };
  const moved = { recipe, last: { text: "글자를 10픽셀 아래로", chosen: null, changes: [{ part: "wordmark", key: "dy", by: 10 }] } };
  const red = { recipe, last: { text: "수정을 붉게", chosen: null, changes: [{ part: "crystal", key: "color", to: "red" }] } };
  const short = r => r.ask ? "?" : r.commands ? r.commands[0] + (r.times ?? "") : (r.revise ? "~" : "") + r.changes.map(c => `${c.part}.${c.key}${c.restore ? "!" : c.to !== undefined ? `=${c.to}` : (c.by > 0 ? "+" : "") + c.by}`).join(" ");
  const all = (past, chosen, list) => { for (const [said, meant] of Object.entries(list)) assert.equal(short(understand(said, nexus, chosen, past)), meant, said); };
  all({ recipe }, null, {
    "음 저기 글자를 어 십 픽셀 아래로 내려줘": "wordmark.dy+10", "어 그 가운데 수정만 음 조금 더 밝게 해 주세요": "crystal.light+8", "글자를 글자를 조금 더 크게": "wordmark.scale+5",
    "글자를 10픽셀 아니 5픽셀 아래로": "wordmark.dy+5", "글자를 붉게 아니 파랗게 해줘": "wordmark.color=blue", "글자를 아니 수정을 붉게": "crystal.color=red", "글자를 크게 아니 작게": "wordmark.scale-10",
    "글자를 10픽셀 아래로 아니 위로": "wordmark.dy-10", "붉게 아니 글자를": "wordmark.color=red", "글자를 붉게 아니 10픽셀 아래로": "wordmark.dy+10", "글자를 붉게 아니": "?",
    "수정 말고 띠만 붉게": "ring.color=red", "수정이 아니라 띠를 붉게": "ring.color=red", "수정을 빨강 말고 파랑으로": "crystal.color=blue",
    "가운데 수정만 붉게 하고 나머지는 그대로 둬": "crystal.color=red", "수정만 붉게 나머지는 그대로": "crystal.color=red", "수정만 붉게 하고 다른 데는 건드리지 마": "crystal.color=red",
    "글자는 건드리지 말고 수정만 붉게": "crystal.color=red", "글자랑 띠는 그대로 수정만 초록색": "crystal.color=green", "글자는 크기는 그대로 두고 색만 붉게": "wordmark.color=red",
    "글자는 그대로 두고 글자를 크게": "?", "글자는 그대로": "?", "글자 크게 하지 마": "?", "전부 붉게": "?", "글자 빼고 다 붉게": "?", "수정, 띠 붉게": "crystal.color=red ring.color=red",
    "영역 1을 파랗게 하고 글자는 스무 픽셀 위로": "area1.color=blue wordmark.dy-20", "글자를 스물다섯 픽셀 왼쪽으로": "wordmark.dx-25", "글자 굵기 1.5픽셀 굵게": "wordmark.thick+1.5",
    "글자가 너무 커": "wordmark.scale-5", "글자를 덜 굵게": "wordmark.thick-1", "글자 간격이 너무 넓어": "wordmark.space-3",
    "글자 색을 네이비로 하고 5픽셀 위로 올리고 띠는 조금 밝게": "wordmark.color=navy wordmark.dy-5 ring.light+8",
    "세 번 되돌려": "undo3", "되돌려": "undo", "전부 원래대로": "reset", "원래대로": "?", "글자 색만 원래대로": "wordmark.color!", "크기만 되돌려줘": "wordmark.scale!", "색만 원래대로": "?", "밝기만 원래대로": "?",
    "크기는 원래대로 하고 글자 색은 파랗게": "wordmark.scale! wordmark.color=blue", "글자 위치를 원래대로": "wordmark.dx! wordmark.dy!", "디자인 제안해줘": "?" });
  all(moved, "wordmark", { "아니 5픽셀": "~wordmark.dy+5", "아니 위로": "~wordmark.dy-10", "아니 글자 말고 심벌을": "~symbol.dy+10", "아니야 취소해줘": "undo", "아니": "?",
    "조금 더": "wordmark.dy+5", "조금만 더": "wordmark.dy+5", "한 번 더": "wordmark.dy+10", "더 많이": "wordmark.dy+20", "반대로": "~wordmark.dy-10", "너무 많아": "wordmark.dy-5",
    "색만 원래대로": "wordmark.color!", "글자만 되돌려줘": "wordmark.all!", "그거 붉게": "wordmark.color=red" });
  all(red, "crystal", { "아니 파랗게": "~crystal.color=blue", "아니 띠를": "~ring.color=red", "조금 더": "?", "더 밝게": "crystal.light+15" });
  // Without a sentence before, nothing is carried over.
  all({}, null, { "조금 더": "?", "아니 5픽셀": "?", "색만 원래대로": "?" });
  assert.deepEqual(apply(recipe, [{ part: "wordmark", key: "color", restore: true }, { part: "crystal", key: "all", restore: true }]), { wordmark: { dy: 10, scale: 90 } });
  assert.ok(understand("붉게", []).ask, "no parts yet: asks to mark one");
});

test("moving, thickness, size, spacing and colour change exactly the named part", async () => {
  const picture = drawn(), design = open(picture, entry), before = picture.data.slice();
  assert.deepEqual(design.parts.map(p => [p.name, ...p.box]), [["bar", 20, 20, 120, 30], ["square", 150, 60, 180, 90], ["word", 20, 80, 50, 100]]);
  const moved = render(design, { bar: { dx: 7, dy: -4 } }).picture;
  for (let y = 0; y < 120; y++) for (let x = 0; x < 200; x++) { // every pixel, counted here again without the tool's own check
    const want = x >= 27 && x < 127 && y >= 16 && y < 26 ? [0, 16, 58] : x >= 20 && x < 120 && y >= 20 && y < 30 ? [255, 255, 255] : at(picture, x, y);
    assert.deepEqual(at(moved, x, y), want, `${x},${y}`);
  }
  assert.deepEqual(render(design, { bar: { thick: 2 } }).boxes.bar, [18, 18, 122, 32]);
  assert.deepEqual(render(design, { bar: { thick: -2 } }).boxes.bar, [22, 22, 118, 28]);
  assert.deepEqual(render(design, { square: { scale: 200 } }).boxes.square, [135, 45, 195, 105]);
  assert.deepEqual(render(design, { word: { space: 6 } }).boxes.word, [17, 80, 53, 100]);
  assert.deepEqual(at(render(design, { bar: { color: "red" } }).picture, 60, 25), [200, 30, 30]);
  const all = await finish(design, { bar: { color: "green", thick: 1.5 }, square: { scale: 80, light: 20 } });
  assert.ok(all.check.ok && all.check.outside === 0 && all.check.inside > 0);
  assert.deepEqual(picture.data, before, "the original is never written to");
});

test("what cannot be done honestly is refused", async () => {
  const design = open(drawn(), entry);
  for (const [wish, why] of [[{ bar: { dy: -40 } }, /밖으로/], [{ bar: { dy: 60 } }, /겹칩니다/], [{ bar: { thick: -6 } }, /사라집니다/], [{ bar: { space: 5 } }, /한 덩어리/], [{ bar: { color: "white" } }, /보이지 않게/],
    [{ wing: { dx: 1 } }, /없습니다/], [{ bar: { dx: 1.5 } }, /올바르지/], [{ bar: { dx: "1" } }, /올바르지/], [{ bar: { scale: 9999 } }, /까지입니다/], [{ bar: { color: "url(x)" } }, /모르는 색/], [{ bar: { opacity: 1 } }, /바꿀 수 있는 값/], [[], /목록/]]) assert.throws(() => render(design, wish), why, JSON.stringify(wish));
  await assert.rejects(finish(design, {}), /바뀐 것이 없습니다/);
  const nexus = open(await load("design/approved/nexus-logo-2.png"), book["nexus/logo@2"]);
  assert.throws(() => render(nexus, { crystal: { dx: 5 } }), /지어내야/);
  assert.throws(() => render(nexus, { symbol: { thick: 2 } }), /여러 색/);
  const other = drawn(), allowed = new Uint8Array(200 * 120);
  other.data[0] ^= 1;
  assert.deepEqual(guard(drawn(), other, allowed), { ok: false, inside: 0, outside: 1 });
});

test("the file is a real PNG, the same bytes each time, and every filter is read", async () => {
  for (const step of [3, 4]) {
    const picture = drawn(step), bytes = encode(picture);
    assert.deepEqual((await decode(bytes)).data, picture.data);
    assert.equal(await digest(encode(drawn(step))), await digest(bytes));
    // Another program unpacks it: Node's own zlib.
    const body = []; for (let i = 8; i < bytes.length;) { const n = Buffer.from(bytes).readUInt32BE(i); if (Buffer.from(bytes).toString("latin1", i + 4, i + 8) === "IDAT") body.push(bytes.subarray(i + 8, i + 8 + n)); i += 12 + n; }
    assert.equal(zlib.inflateSync(Buffer.concat(body)).length, (200 * step + 1) * 120);
  }
  const noise = { width: 300, height: 40, step: 3, data: Uint8Array.from({ length: 36000 }, (_, i) => (i * 7919 ^ i >> 3) & 255) };
  assert.deepEqual((await decode(encode(noise))).data, noise.data);
  const broken = encode(drawn()); broken[60] ^= 1;
  await assert.rejects(decode(broken), /손상/);
  await assert.rejects(decode(new Uint8Array(20)), /PNG/);
});

test("the approved originals: the same colours as design_edit.py, and every pixel elsewhere stays", async () => {
  for (const item of items.filter(i => i.edit?.regions && i.file)) {
    const parent = items.find(i => i.id === item.parent), wish = Object.fromEntries(item.edit.regions.map(r => [r, { color: item.edit.color }]));
    assert.deepEqual(render(open(await load(parent.file), book[parent.id]), wish).picture.data, (await load(item.file)).data, item.id);
  }
  for (const item of items.filter(i => i.edit?.recipe && i.file)) { // approved on the phone: made again from the list
    const parent = items.find(i => i.id === item.parent);
    assert.equal((await finish(open(await load(book[parent.id].pixels?.file ?? parent.file), book[parent.id], item.edit.areas), item.edit.recipe)).sha256, item.sha256, item.id);
  }
  const design = open(await load("design/approved/ab-workspace-logo-2.png"), book["ab-workspace/logo@2"]);
  const done = await finish(design, { letters: { thick: -2, scale: 95 }, bar: { color: "red", scale: 90 } });
  assert.equal(done.check.outside, 0);
  assert.deepEqual(done.boxes.circle, [89, 94, 1155, 1166]);
  // The next edit can begin from the result.
  const again = open(done.picture, follow(book["ab-workspace/logo@2"], done));
  assert.deepEqual(again.parts.map(p => [p.name, p.box.map((v, i) => Math.abs(v - done.boxes[p.name][i]) <= 1)]), again.parts.map(p => [p.name, [true, true, true, true]]));
});

test("an unregistered file: its shapes are found, and a ground of several colours is refused", () => {
  assert.deepEqual(open(drawn()).parts.map(p => p.label), ["요소 1", "요소 2", "요소 3", "요소 4"]);
  const mixed = drawn(); for (let i = 0; i < 200 * 3 * 60; i++) mixed.data[i] = i / 200 & 255;
  const seen = open(mixed);
  assert.deepEqual(seen.parts, [], "it opens all the same (#282)");
  assert.match(seen.note, /한 가지 색/);
});

test("a part marked by finger on a picture that cannot be divided changes alone", async () => {
  // A ground of many colours; on it a white ring with a hole, and a dark square.
  const width = 160, height = 120, data = new Uint8Array(width * height * 3), ring = (x, y) => { const d = Math.hypot(x - 50, y - 60); return d < 30 && d > 12; }, square = (x, y) => x >= 110 && x < 140 && y >= 40 && y < 70;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set(ring(x, y) ? [250, 250, 250] : square(x, y) ? [20, 20, 22] : [40 + x, 90 + y, 200 - x], (y * width + x) * 3);
  const picture = { width, height, step: 3, data }, touch = outline(mark(picture, [[28, 60]], [], 30), width, height), loop = outline(mark(picture, [], [[[105, 35], [145, 35], [145, 75], [105, 75]]], 0), width, height);
  assert.ok(touch.split(".").length <= 480 && touch.length < 2400);
  const areas = { area1: { label: "고리", line: touch }, area2: { label: "영역 2", line: loop } }, design = open(picture, null, areas);
  assert.deepEqual(design.parts.map(p => [p.name, p.label, p.free]), [["area1", "고리", false], ["area2", "영역 2", false]]);
  const done = await finish(design, { area1: { color: "red" }, area2: { light: 40 } });
  assert.equal(done.check.outside, 0);
  assert.deepEqual(at(done.picture, 50, 60), at(picture, 50, 60), "the hole is not part of the ring");
  assert.deepEqual(at(done.picture, 80, 110), at(picture, 80, 110));
  const [r, g, b] = at(done.picture, 28, 60);
  assert.ok(r > 180 && g < 60 && b < 60, `white takes the colour: ${r},${g},${b}`);
  assert.throws(() => render(design, { area1: { dx: 5 } }), /지어내야/);
  assert.equal(outline(new Uint8Array(100), 10, 10), "");
  for (const [bad, why] of [[{ area1: { label: "<b>", line: touch } }, /형식/], [{ area1: { label: "가", line: "1.2.3" } }, /형식/], [{ area1: { label: "가", line: "1.1.900.1.900.900" } }, /밖/], [{ __proto: { label: "가", line: touch } }, /형식/], [[], /목록/]]) assert.throws(() => open(picture, null, bad), why);
});

test("the approved logos that came as WebP: every part can be changed, and nothing else moves (#282)", async () => {
  for (const id of ["ab-workspace/logo@3", "bch/logo@1"]) {
    const entry = book[id], bytes = fs.readFileSync(new URL(entry.pixels.file, root));
    assert.equal(await digest(bytes), entry.pixels.sha256);
    const design = open(await decode(bytes), entry), marks = { area1: { label: "점", line: "700.300.760.300.760.360.700.360" } };
    for (const part of design.parts) { const r = render(design, { [part.name]: { color: "purple" } }), check = guard(design.picture, r.picture, r.allowed); assert.ok(check.ok && check.inside > 1000, `${id} ${part.name}`); }
    const wish = { letters: { color: "red" }, area1: { light: -20 } }, done = await finish(open(design.picture, entry, marks), wish), next = follow(entry, done, marks);
    assert.equal(next.pixels, undefined);
    assert.ok(open(done.picture, next).parts.some(p => p.name === "area1"), "the next edit can begin from it");
  }
});

test("numbers add up from the original and read as words", () => {
  const parts = open(drawn(), entry).parts;
  let recipe = apply({}, [{ part: "bar", key: "scale", by: 10 }]);
  recipe = apply(recipe, [{ part: "bar", key: "scale", by: 10 }, { part: "bar", key: "dy", by: -3 }]);
  assert.deepEqual(recipe, { bar: { scale: 121, dy: -3 } });
  assert.deepEqual(describe(recipe, parts), ["막대: 크기 121%, 위로 3px"]);
  assert.deepEqual(clean(apply(recipe, [{ part: "bar", key: "scale", to: 100 }, { part: "bar", key: "dy", by: 3 }]), parts), {});
});

test("a HEX code and the colours of the palettes, typed or said (#300)", () => {
  for (const [text, code] of [["#FF8800", "#ff8800"], ["ff8800", "#ff8800"], [" #f80 ", "#ff8800"], ["#ff88", null], ["#gg0000", null], ["", null], ["#ff880011", null]]) assert.equal(readHex(text), code, text);
  for (const hex of ["#000000", "#ffffff", "#ff8800", "#0a1730", "#f8c8dc", "#00ff01", "#7f7f80"]) assert.equal(fromHsv(toHsv(hex)), hex);
  assert.deepEqual(toHsv("#ff0000"), [0, 100, 100]);
  const all = Object.values(PALETTES).flatMap(([, list]) => list.map(([c]) => c));
  assert.ok(all.length === 48 && new Set(all.map(hexOf)).size === 48 && all.every(c => isColor(c) && colorName(c) !== c));
  const parts = [{ name: "wordmark", label: "글자", names: ["글자"] }, { name: "crystal", label: "수정", names: ["수정"] }];
  const color = said => { const r = understand(said, parts); return r.ask ? "?" : r.changes.map(c => (c.key === "color" ? c.to : `${c.key}${c.to ?? c.by}`)).join(" "); };
  for (const [said, meant] of Object.entries({
    "글자를 #FF8800으로": "#ff8800", "글자를 #f80으로 바꿔": "#ff8800", "글자를 FF8800으로": "#ff8800", "글자를 샵 FF 88 00으로": "#ff8800", "글자를 샵 에프에프팔팔공공으로": "#ff8800", "글자 색상 코드 비 씨 디 일 삼 사로": "#bcd134",
    "글자를 헥스 코드 0a1b3c로 해줘": "#0a1b3c", "글자를 #f80 으로 하고 10픽셀 아래로": "#ff8800 dy10", "글자를 #ff8800 10픽셀 아래로": "#ff8800 dy10", "글자를 #f80 100픽셀 아래로": "#ff8800 dy100",
    "글자를 샵 이이팔팔공공으로": "?", "글자를 샵 에프에프팔팔공으로": "?", "글자를 #ff88로": "?",
    "글자를 파스텔 분홍으로": "#f8c8dc", "글자를 연한 파란색으로": "#b9cdf5", "글자를 파스텔톤의 초록으로": "#bfe3c0", "글자를 진한 초록으로": "#0f4d2a", "글자를 어두운 회색으로": "#5c6066", "글자를 버건디로": "#6e1423", "글자를 올리브색으로": "#55601c",
    "글자를 민트색으로 바꿔줘": "#b8ead6", "글자를 갈색으로 아니 베이지로": "#dccbb0", "글자를 붉게": "red", "글자를 진하게": "sat20", "글자를 연하게": "sat-20", "글자를 10픽셀 올리고 크림색으로": "dy-10 #f3ead3",
  })) assert.equal(color(said), meant, said);
  assert.equal(codes("beaded 크게", [{ names: ["beaded"] }]).text, "beaded 크게", "the name of a layer is not a colour");
  assert.deepEqual(describe({ wordmark: { color: "#f8c8dc" }, crystal: { color: "#123456" } }, parts), ["글자: 색 파스텔 분홍 #f8c8dc", "수정: 색 #123456"]);
});

test("a shaded part takes the exact colour, not only its hue, and keeps light and shade (#300)", async () => {
  const design = open(await load("design/approved/nexus-logo-2.png"), book["nexus/logo@2"]), { width, height, step } = design.picture;
  const middle = (picture, allowed) => { // of the pixels that belong to the part
    const sum = [0, 0, 0]; let n = 0;
    for (let i = 0; i < width * height; i++) if (allowed[i]) { n++; for (let k = 0; k < 3; k++) sum[k] += picture.data[i * step + k]; }
    return sum.map(v => v / n);
  };
  const seen = {};
  for (const color of ["#f8c8dc", "#7a1c4e", "#dccbb0", "black", "#ffffff"]) {
    const made = render(design, { crystal: { color } }), check = guard(design.picture, made.picture, made.allowed);
    assert.equal(check.outside, 0);
    const got = middle(made.picture, made.allowed), want = toRgb(hexOf(color));
    seen[color] = got;
    assert.ok(got.every((v, k) => Math.abs(v - want[k]) < 60), `${color}: ${got.map(Math.round)} for ${want}`);
    const tones = new Set(); for (let i = 0; i < width * height; i++) if (made.allowed[i]) tones.add(made.picture.data[i * step]);
    assert.ok(tones.size > 60, `${color}: the facets are still there (${tones.size})`);
  }
  assert.ok(seen["#f8c8dc"][1] - seen["#7a1c4e"][1] > 80, "a pastel and a deep tone of one hue differ");
  // The quick picture under the finger has the colours of the full one.
  const large = open(await decode(fs.readFileSync(new URL(book["bch/logo@1"].pixels.file, root))), book["bch/logo@1"]);
  for (const [name, color] of [["disc", "#b9cdf5"], ["letters", "#7a1c4e"], ["disc", "red"]]) {
    const wish = { rim: { color: "purple" }, [name]: { color, light: 5 } }, quick = sketch(large, wish, name).picture, full = render(large, wish).picture, by = Math.ceil(full.width / 640);
    let off = 0;
    for (let y = 0; y < quick.height; y++) for (let x = 0; x < quick.width; x++) for (let k = 0; k < 3; k++) off += Math.abs(quick.data[(y * quick.width + x) * quick.step + k] - full.data[(y * by * full.width + x * by) * full.step + k]);
    assert.ok(quick.width === Math.ceil(full.width / by) && off / (quick.width * quick.height * 3) < 1, `${name} ${color}: ${off / (quick.width * quick.height * 3)}`);
  }
  // Also from very dark to very light: the colour that was chosen, not a grey one.
  const dark = render(large, { disc: { color: "#f3ead3" } }), step2 = dark.picture.step, sum = [0, 0, 0]; let count = 0;
  for (let i = 0; i < dark.allowed.length; i++) if (dark.allowed[i]) { count++; for (let k = 0; k < 3; k++) sum[k] += dark.picture.data[i * step2 + k]; }
  assert.ok(sum.every((v, k) => Math.abs(v / count - toRgb("#f3ead3")[k]) < 40), sum.map(v => Math.round(v / count)).join());
  // The outline of the part is remembered between two colours; another part in between must not get it.
  const fresh = async wish => render(open(await load("design/approved/nexus-logo-2.png"), book["nexus/logo@2"]), wish).picture.data;
  for (const wish of [{ ring: { color: "#dccbb0" } }, { crystal: { color: "red" }, ring: { color: "red" } }, { crystal: { color: "red" }, ring: { light: 10 } }]) assert.deepEqual(render(design, wish).picture.data, await fresh(wish));
});
