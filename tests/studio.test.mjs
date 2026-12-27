// DESIGN STUDIO (#250): the sentences, the numbers and the pixels. No browser, no network.
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import zlib from "node:zlib";
import { clean, decode, digest, encode, finish, follow, guard, open, render } from "../docs/dashboard/studio-engine.js";
import { apply, describe, understand } from "../docs/dashboard/studio-words.js";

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
  for (const said of ["", "붉게", "날개를 붉게", "글자 10픽셀", "배경을 검게", "수정 말고 띠만 붉게", "글자를 옆으로 옮겨", "글자 10픽셀 크게", "더 예쁘게", "글자 크게 하지 마"]) assert.ok(understand(said, nexus).ask, said);
  assert.ok(understand("날개를 붉게", nexus, "crystal").ask);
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
  assert.throws(() => render(nexus, { crystal: { color: "black" } }), /흰색, 회색, 검은색/);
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
    assert.equal((await finish(open(await load(parent.file), book[parent.id]), item.edit.recipe)).sha256, item.sha256, item.id);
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
  assert.throws(() => open(mixed), /한 가지 색/);
});

test("numbers add up from the original and read as words", () => {
  const parts = open(drawn(), entry).parts;
  let recipe = apply({}, [{ part: "bar", key: "scale", by: 10 }]);
  recipe = apply(recipe, [{ part: "bar", key: "scale", by: 10 }, { part: "bar", key: "dy", by: -3 }]);
  assert.deepEqual(recipe, { bar: { scale: 121, dy: -3 } });
  assert.deepEqual(describe(recipe, parts), ["막대: 크기 121%, 위로 3px"]);
  assert.deepEqual(clean(apply(recipe, [{ part: "bar", key: "scale", to: 100 }, { part: "bar", key: "dy", by: 3 }]), parts), {});
});
