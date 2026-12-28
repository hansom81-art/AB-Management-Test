// DESIGN STUDIO (#250): changes only the named parts of an original and proves that nothing else moved.
// The same file runs on the phone and in Node (scripts/design_render.mjs), and it writes the PNG itself, so that the
// SHA-256 the user approves on the phone is the one a session gets when it makes the picture again.
// Every result is made from the original and a list of numbers, never from an earlier result: undo loses nothing.

export class Refused extends Error {}
const no = text => { throw new Refused(text); };

export const COLORS = { red: 2, orange: 28, yellow: 50, green: 130, cyan: 185, blue: 215, purple: 275, pink: 325 }; // hues of design_edit.py
export const PAINT = { red: "#c81e1e", orange: "#e8730c", yellow: "#f2c200", green: "#1e9e4a", cyan: "#00bcd4", blue: "#1565d8", purple: "#7b3fc4",
  pink: "#e0468f", navy: "#00103a", black: "#111111", white: "#ffffff", gray: "#8a8d93" };
const SPREAD = .25, DEPTH = .45; // see design_edit.py
const PART = 12, HALO = 1; // how far from the ground a pixel is part of a shape, and how far its soft edge still is
/** What may be set, with its smallest and largest value. */
export const LIMITS = { light: [-90, 90], sat: [-100, 100], thick: [-8, 12], scale: [20, 300], dx: [-2000, 2000], dy: [-2000, 2000], space: [-100, 200] };
const NONE = { light: 0, sat: 0, thick: 0, scale: 100, dx: 0, dy: 0, space: 0 };
export const valueOf = (recipe, name, key) => recipe[name]?.[key] ?? NONE[key] ?? null;

/** Only known parts, known settings and numbers within their limits. What changes nothing is left out. */
export function clean(recipe, parts) {
  const out = {};
  if (!recipe || typeof recipe !== "object" || Array.isArray(recipe)) no("수치 목록이 아닙니다");
  for (const name of Object.keys(recipe).sort()) {
    const part = parts.find(p => p.name === name) ?? no(`'${name}' 부분이 없습니다`), set = {};
    for (const key of Object.keys(recipe[name]).sort()) {
      const value = recipe[name][key];
      if (key === "color") {
        if (value === null) continue;
        if (!(Object.hasOwn(PAINT, value) || /^#[0-9a-f]{6}$/.test(value))) no("모르는 색입니다");
        set.color = value;
        continue;
      }
      const [low, high] = Object.hasOwn(LIMITS, key) ? LIMITS[key] : no(`'${key}'은 바꿀 수 있는 값이 아닙니다`);
      if (typeof value !== "number" || !Number.isInteger(key === "thick" ? value * 2 : value)) no("수치가 올바르지 않습니다");
      if (value < low || value > high) no(`${WORDS[key]}은 ${low}부터 ${high}까지입니다`);
      if (value === NONE[key]) continue;
      if (!part.free && !["light", "sat"].includes(key)) no(`'${part.label}'은 명암이 있는 그림 위에 있어 색과 밝기만 바꿀 수 있습니다. 옮기거나 키우면 뒤의 그림을 지어내야 합니다`);
      set[key] = value;
    }
    if (Object.keys(set).length) out[name] = set;
  }
  return out;
}
export const WORDS = { color: "색", light: "밝기", sat: "진하기", thick: "굵기", scale: "크기", dx: "가로 위치", dy: "세로 위치", space: "글자 간격" };

// --- PNG ---------------------------------------------------------------------------------------------------------------

const CRC = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ n >>> 1 : n >>> 1; return n; });
function crc(bytes, from, to) {
  let c = ~0;
  for (let i = from; i < to; i++) c = CRC[(c ^ bytes[i]) & 255] ^ c >>> 8;
  return ~c >>> 0;
}
const paeth = (a, b, c) => { const p = Math.abs(b - c), q = Math.abs(a - c), r = Math.abs(a + b - 2 * c); return p <= q && p <= r ? a : q <= r ? b : c; };

export async function decode(bytes) {
  bytes = new Uint8Array(bytes);
  if ([137, 80, 78, 71, 13, 10, 26, 10].some((v, i) => bytes[i] !== v)) no("PNG 파일이 아닙니다");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length), packed = [];
  let head = null;
  for (let at = 8; at + 12 <= bytes.length;) {
    const length = view.getUint32(at), kind = String.fromCharCode(...bytes.subarray(at + 4, at + 8)), end = at + 8 + length;
    if (end + 4 > bytes.length || crc(bytes, at + 4, end) !== view.getUint32(end)) no("PNG 파일이 손상됐습니다");
    if (kind === "IHDR") head = { width: view.getUint32(at + 8), height: view.getUint32(at + 12), kind: [...bytes.subarray(at + 16, at + 21)] };
    else if (kind === "tRNS") no("투명색을 따로 적은 PNG는 다루지 않습니다");
    else if (kind === "IDAT") packed.push(bytes.subarray(at + 8, end));
    else if (kind === "IEND") break;
    at = end + 4;
  }
  if (!head || head.kind[0] !== 8 || ![2, 6].includes(head.kind[1]) || head.kind[4]) no("8비트 RGB 또는 RGBA PNG만 다룹니다");
  const { width, height } = head, step = head.kind[1] === 2 ? 3 : 4, stride = width * step;
  if (width * height > 2 ** 24) no("그림이 너무 큽니다. 1600만 화소까지 다룹니다");
  let flat;
  try {
    flat = new Uint8Array(await new Response(new Blob(packed).stream().pipeThrough(new DecompressionStream("deflate"))).arrayBuffer());
  } catch { no("PNG 파일이 손상됐습니다"); }
  if (flat.length !== (stride + 1) * height) no("PNG 파일의 크기가 맞지 않습니다");
  const data = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const kind = flat[y * (stride + 1)], from = y * (stride + 1) + 1, to = y * stride;
    if (kind > 4) no("PNG 파일이 손상됐습니다");
    for (let i = 0; i < stride; i++) {
      const a = i >= step ? data[to + i - step] : 0, b = y ? data[to + i - stride] : 0, c = i >= step && y ? data[to + i - stride - step] : 0;
      data[to + i] = flat[from + i] + (kind === 0 ? 0 : kind === 1 ? a : kind === 2 ? b : kind === 3 ? a + b >> 1 : paeth(a, b, c));
    }
  }
  return { width, height, step, data };
}

/** Deflate with the fixed code. Browsers pack differently from each other; this must give the same bytes everywhere. */
function deflate(raw) {
  let out = new Uint8Array(raw.length + (raw.length >> 3) + 64), at = 2, hold = 0, held = 0;
  out[0] = 0x78; out[1] = 0x01;
  const bits = (value, count) => { hold |= value << held; held += count; while (held >= 8) { out[at++] = hold; hold >>>= 8; held -= 8; } };
  const turned = (value, count) => { let r = 0; for (let i = 0; i < count; i++) r |= (value >> i & 1) << count - 1 - i; return r; };
  const code = Array.from({ length: 288 }, (_, v) => v < 144 ? [turned(48 + v, 8), 8] : v < 256 ? [turned(400 + v - 144, 9), 9] : v < 280 ? [turned(v - 256, 7), 7] : [turned(192 + v - 280, 8), 8]);
  const far = Array.from({ length: 30 }, (_, v) => turned(v, 5));
  const steps = (first, count, group) => { const list = []; let base = first; for (let i = 0; i < count; i++) { const extra = Math.max(0, (i >> group) - 1); list.push([base, extra]); base += 1 << extra; } return list; };
  const lengths = steps(3, 28, 2), ways = steps(1, 30, 1);
  const pick = (list, value) => { let i = list.length - 1; while (list[i][0] > value) i--; return i; };
  const lengthOf = Uint8Array.from({ length: 259 }, (_, n) => n < 3 ? 0 : n === 258 ? 28 : pick(lengths, n));
  const table = new Int32Array(1 << 15).fill(-1);
  bits(1, 1); bits(1, 2);
  for (let i = 0; i < raw.length;) {
    let best = 0, back = 0;
    if (i + 3 <= raw.length) {
      const key = (raw[i] * 0x1e35 ^ raw[i + 1] * 0x3d7 ^ raw[i + 2] * 0x1f) & 0x7fff, last = table[key];
      table[key] = i;
      if (last >= 0 && i - last <= 32768) {
        const end = Math.min(258, raw.length - i);
        while (best < end && raw[last + best] === raw[i + best]) best++;
        back = i - last;
      }
    }
    if (best < 4) { bits(...code[raw[i++]]); continue; }
    const n = lengthOf[best], way = pick(ways, back);
    bits(...code[257 + n]);
    if (n < 28) bits(best - lengths[n][0], lengths[n][1]);
    bits(far[way], 5); bits(back - ways[way][0], ways[way][1]);
    i += best;
  }
  bits(...code[256]);
  if (held) bits(0, 8 - held);
  let a = 1, b = 0;
  for (let i = 0; i < raw.length; i++) { a = (a + raw[i]) % 65521; b = (b + a) % 65521; }
  out.set([b >> 8, b & 255, a >> 8, a & 255], at);
  return out.subarray(0, at + 4);
}

export function encode({ width, height, step, data }) {
  const stride = width * step, flat = new Uint8Array((stride + 1) * height), line = [0, 1, 2, 3].map(() => new Uint8Array(stride));
  for (let y = 0; y < height; y++) {
    const from = y * stride, sums = [0, 0, 0, 0];
    for (let i = 0; i < stride; i++) {
      const v = data[from + i], a = i >= step ? data[from + i - step] : 0, b = y ? data[from + i - stride] : 0, c = i >= step && y ? data[from + i - stride - step] : 0;
      line[0][i] = v; line[1][i] = v - a; line[2][i] = v - b; line[3][i] = v - paeth(a, b, c);
      for (let k = 0; k < 4; k++) { const s = line[k][i]; sums[k] += s < 128 ? s : 256 - s; }
    }
    const best = sums.indexOf(Math.min(...sums));
    flat[y * (stride + 1)] = best === 3 ? 4 : best;
    flat.set(line[best], y * (stride + 1) + 1);
  }
  const body = deflate(flat), out = new Uint8Array(8 + 25 + 12 + body.length + 12), view = new DataView(out.buffer);
  out.set([137, 80, 78, 71, 13, 10, 26, 10]);
  let at = 8;
  const chunk = (kind, bytes) => {
    view.setUint32(at, bytes.length);
    out.set([...kind].map(c => c.charCodeAt(0)), at + 4); out.set(bytes, at + 8);
    view.setUint32(at + 8 + bytes.length, crc(out, at + 4, at + 8 + bytes.length));
    at += 12 + bytes.length;
  };
  const head = new Uint8Array(13), size = new DataView(head.buffer);
  size.setUint32(0, width); size.setUint32(4, height); head.set([8, step === 3 ? 2 : 6], 8);
  chunk("IHDR", head); chunk("IDAT", body); chunk("IEND", new Uint8Array(0));
  return out;
}

export async function digest(bytes) {
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map(b => b.toString(16).padStart(2, "0")).join("");
}

// --- Shaded regions: the same outlines and the same colour change as design_edit.py -------------------------------------

function inside(points, x, y) {
  let odd = false, [x1, y1] = points.at(-1);
  for (const [x2, y2] of points) {
    if (y1 > y !== y2 > y && x < (x2 - x1) * (y - y1) / (y2 - y1) + x1) odd = !odd;
    [x1, y1] = [x2, y2];
  }
  return odd;
}
const SPOTS = [.125, .375, .625, .875];
function share(points, x, y) {
  let hits = 0;
  for (const a of SPOTS) for (const b of SPOTS) hits += inside(points, x + a, y + b);
  return hits / 16;
}
/** The hits of share() for one whole row: a photo has millions of pixels, and an outline drawn by finger many corners. */
function scan(points, y, x0, row) {
  row.fill(0);
  for (const b of SPOTS) {
    const line = y + b, cuts = [];
    let [x1, y1] = points.at(-1);
    for (const [x2, y2] of points) {
      if (y1 > line !== y2 > line) cuts.push((x2 - x1) * (line - y1) / (y2 - y1) + x1);
      [x1, y1] = [x2, y2];
    }
    cuts.sort((a, c) => a - c);
    for (let i = 0; i + 1 < cuts.length; i += 2) {
      for (let x = Math.max(x0, Math.floor(cuts[i]) - 1); x < x0 + row.length && x <= cuts[i + 1]; x++) for (const a of SPOTS) if (x + a >= cuts[i] && x + a < cuts[i + 1]) row[x - x0]++;
    }
  }
}
function band(region, x, y, full = region.full, fade = region.fade) {
  const [cx, cy, a, b] = region.ellipse, px = Math.abs(x + .5 - cx), py = Math.abs(y + .5 - cy);
  let t = Math.PI / 4;
  for (let i = 0; i < 4; i++) {
    const ex = (a * a - b * b) * Math.cos(t) ** 3 / a, ey = (b * b - a * a) * Math.sin(t) ** 3 / b;
    const r = Math.hypot(a * Math.cos(t) - ex, b * Math.sin(t) - ey), q = Math.hypot(px - ex, py - ey) || 1e-9;
    t = Math.atan2(Math.max(0, (py - ey) * r / q + ey) / b, Math.max(0, (px - ex) * r / q + ex) / a);
  }
  const away = Math.hypot(a * Math.cos(t) - px, b * Math.sin(t) - py);
  if (away >= fade) return 0;
  let weight = away <= full ? 1 : (fade - away) / (fade - full);
  if (region.behind && y + .5 < cy) weight *= 1 - share(region.behind, x, y);
  return weight;
}
/** How strongly each pixel belongs to the region. `kept` are regions in front of it that stay as they are. */
function shade(picture, region, kept) {
  const weights = new Float64Array(picture.width * picture.height), { polygon } = region;
  const [left, top, right, bottom] = polygon
    ? [Math.min(...polygon.map(p => p[0])), Math.min(...polygon.map(p => p[1])), Math.max(...polygon.map(p => p[0])), Math.max(...polygon.map(p => p[1]))]
    : [region.ellipse[0] - region.ellipse[2] - region.fade, region.ellipse[1] - region.ellipse[3] - region.fade,
       region.ellipse[0] + region.ellipse[2] + region.fade, region.ellipse[1] + region.ellipse[3] + region.fade];
  const x0 = Math.max(0, Math.floor(left)), x1 = Math.min(picture.width, Math.ceil(right) + 1), row = polygon ? new Uint8Array(x1 - x0) : null;
  for (let y = Math.max(0, Math.floor(top)); y < Math.min(picture.height, Math.ceil(bottom) + 1); y++) {
    if (row) scan(polygon, y, x0, row);
    for (let x = x0; x < x1; x++) {
      let weight = polygon ? row[x - x0] / 16 : band(region, x, y);
      if (weight) for (const other of kept) weight *= 1 - band(other, x, y, ...other.stroke);
      if (weight > 0) weights[y * picture.width + x] = weight;
    }
  }
  return weights;
}

function hsv(r, g, b) {
  const v = Math.max(r, g, b), low = Math.min(r, g, b), d = v - low;
  if (!d) return [0, 0, v];
  const rc = (v - r) / d, gc = (v - g) / d, bc = (v - b) / d;
  const h = r === v ? bc - gc : g === v ? 2 + rc - bc : 4 + gc - rc;
  return [((h / 6) % 1 + 1) % 1, d / v, v];
}
function rgb(h, s, v) {
  if (!s) return [v, v, v];
  const i = Math.trunc(h * 6), f = h * 6 - i, p = v * (1 - s), q = v * (1 - s * f), t = v * (1 - s * (1 - f));
  return [[v, t, p], [q, v, p], [p, v, t], [p, q, v], [t, p, v], [v, p, q]][i % 6];
}
const round = v => { const f = Math.floor(v); return v - f === .5 ? f + (f & 1) : Math.round(v); }; // as Python does
const hex = text => [1, 3, 5].map(i => parseInt(text.slice(i, i + 2), 16));
const byte = v => v < 0 ? 0 : v > 255 ? 255 : v;
function tone(color, light, sat) {
  const grey = .2126 * color[0] + .7152 * color[1] + .0722 * color[2];
  return color.map(v => { const c = byte(grey + (v - grey) * (1 + sat / 100)); return light > 0 ? c + (255 - c) * light / 100 : c * (1 + light / 100); });
}

/** White, grey and black have no hue that could be turned. */
function neutral(data, step, weights) {
  let sum = 0, all = 0;
  for (let at = 0; at < weights.length; at++) if (weights[at]) {
    const r = data[at * step], g = data[at * step + 1], b = data[at * step + 2];
    sum += weights[at] * (Math.max(r, g, b) - Math.min(r, g, b)); all += weights[at];
  }
  return all > 0 && sum / all < 15;
}
/** They take the colour instead: what is bright like light through coloured glass, what is dark like paint on it. */
function dye(data, step, weights, paint, light, sat) {
  let sum = 0, all = 0;
  for (let at = 0; at < weights.length; at++) if (weights[at]) { sum += weights[at] * Math.max(data[at * step], data[at * step + 1], data[at * step + 2]); all += weights[at]; }
  const bright = sum / all >= 110;
  for (let at = 0; at < weights.length; at++) {
    if (!weights[at]) continue;
    const old = [data[at * step], data[at * step + 1], data[at * step + 2]];
    let made = old.map((v, k) => bright ? v * paint[k] / 255 : v + paint[k] * (1 - v / 255));
    if (light || sat) made = tone(made, light, sat);
    for (let i = 0; i < 3; i++) data[at * step + i] = round(old[i] + (made[i] - old[i]) * weights[at]);
  }
}

/** An exact colour (#300): the middle of the part gets its hue, saturation and brightness, and light and shade stay around it. Without this a
 *  pastel and a deep tone of one hue would look the same. Only + - * / after the hue: the phone and a session must get the same bytes. */
function match(data, step, weights, paint, light, sat) {
  const goal = hsv(...paint.map(v => v / 255)), inside = v => Math.min(.98, Math.max(.02, v));
  let x = 0, y = 0, full = 0, bright = 0, all = 0;
  for (let at = 0; at < weights.length; at++) if (weights[at]) {
    const [h, s, v] = hsv(data[at * step] / 255, data[at * step + 1] / 255, data[at * step + 2] / 255);
    x += Math.cos(h * 2 * Math.PI) * s * v; y += Math.sin(h * 2 * Math.PI) * s * v;
    full += weights[at] * s; bright += weights[at] * v; all += weights[at];
  }
  const middle = Math.atan2(y, x) / (2 * Math.PI), usual = Math.max(.02, full / all), more = goal[1] / usual, from = inside(bright / all), to = inside(goal[2]);
  // Brighter: bent, so that black stays black and nothing burns out. Darker: scaled, but a glint without colour stays a glint.
  const bend = Math.max(.03, from * (1 - to) / (to * (1 - from))), less = to / from;
  const level = (s, v) => (less >= 1 ? v / (v + bend * (1 - v)) : v * (less + (1 - less) * Math.max(0, 1 - s / usual) * v));
  for (let at = 0; at < weights.length; at++) {
    if (!weights[at]) continue;
    const old = [data[at * step], data[at * step + 1], data[at * step + 2]], [h, s, v] = hsv(...old.map(c => c / 255)), turn = ((h - middle + .5) % 1 + 1) % 1 - .5;
    let made = rgb(((goal[0] - turn * SPREAD) % 1 + 1) % 1, Math.min(1, s * more), level(s, v)).map(c => c * 255);
    if (light || sat) made = tone(made, light, sat);
    for (let i = 0; i < 3; i++) data[at * step + i] = round(old[i] + (made[i] - old[i]) * weights[at]);
  }
}

/** Turns the hue and leaves light and shade as they are. */
function tint(data, step, weights, { color = null, light = 0, sat = 0 }) {
  if (color !== null && neutral(data, step, weights)) return dye(data, step, weights, hex(PAINT[color] ?? color), light, sat);
  if (color !== null && !Object.hasOwn(COLORS, color)) return match(data, step, weights, hex(PAINT[color] ?? color), light, sat);
  const target = color === null ? null : COLORS[color];
  const glow = h => { const [r, g, b] = rgb(h, 1, 1); return .2126 * r + .7152 * g + .0722 * b; };
  let x = 0, y = 0, brightest = 0;
  if (target !== null) {
    for (let at = 0; at < weights.length; at++) {
      if (!weights[at]) continue;
      const [h, s, v] = hsv(data[at * step] / 255, data[at * step + 1] / 255, data[at * step + 2] / 255);
      x += Math.cos(h * 2 * Math.PI) * s * v; y += Math.sin(h * 2 * Math.PI) * s * v;
      if (s > .3) brightest = Math.max(brightest, glow(h));
    }
  }
  const middle = Math.atan2(y, x) / (2 * Math.PI);
  brightest ||= 1;
  for (let at = 0; at < weights.length; at++) {
    if (!weights[at]) continue;
    const old = [data[at * step], data[at * step + 1], data[at * step + 2]];
    let made = old;
    if (target !== null) {
      const [h, s, v] = hsv(...old.map(c => c / 255)), turn = ((h - middle + .5) % 1 + 1) % 1 - .5;
      made = rgb(((target / 360 - turn * SPREAD) % 1 + 1) % 1, s, v * (1 - DEPTH * s * Math.max(0, 1 - glow(h) / brightest))).map(c => c * 255);
    }
    if (light || sat) made = tone(made, light, sat);
    for (let i = 0; i < 3; i++) data[at * step + i] = round(old[i] + (made[i] - old[i]) * weights[at]);
  }
}

// --- Free shapes: they lie on a plain ground, so the ground behind them is known and nothing has to be invented ----------

/** Every connected shape on the ground, with its soft edge. */
function shapes(picture, ground) {
  const { width, height, step, data } = picture, size = width * height, label = new Int32Array(size), list = [], queue = new Int32Array(size);
  const off = at => { let d = 0; for (let i = 0; i < 3; i++) d = Math.max(d, Math.abs(data[at * step + i] - ground[i])); return d; };
  for (let start = 0; start < size; start++) {
    if (label[start] || off(start) <= PART) continue;
    const box = [width, height, 0, 0], id = list.length + 1;
    let head = 0, tail = 0;
    queue[tail++] = start; label[start] = id;
    while (head < tail) {
      const at = queue[head++], x = at % width, y = (at - x) / width;
      box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.max(box[2], x + 1); box[3] = Math.max(box[3], y + 1);
      for (let j = Math.max(0, y - 1); j <= Math.min(height - 1, y + 1); j++) for (let i = Math.max(0, x - 1); i <= Math.min(width - 1, x + 1); i++) {
        const next = j * width + i;
        if (!label[next] && off(next) > PART) { label[next] = id; queue[tail++] = next; }
      }
    }
    list.push({ id, box, area: tail });
  }
  for (let ring = 0; ring < 10; ring++) { // the soft edge goes to the shape it touches
    const grown = [];
    for (let at = 0; at < size; at++) {
      if (label[at] || off(at) <= HALO) continue;
      const x = at % width, near = (x && label[at - 1]) || (x < width - 1 && label[at + 1]) || label[at - width] || label[at + width];
      if (near) grown.push(at, near);
    }
    for (let i = 0; i < grown.length; i += 2) label[grown[i]] = grown[i + 1];
  }
  return { label, list };
}

const within = (a, b) => a[0] >= b[0] && a[1] >= b[1] && a[2] <= b[2] && a[3] <= b[3];
const joined = boxes => [Math.min(...boxes.map(b => b[0])), Math.min(...boxes.map(b => b[1])), Math.max(...boxes.map(b => b[2])), Math.max(...boxes.map(b => b[3]))];

/** The parts of an original. `entry` is its registration in design/regions.json; without one the shapes are found.
 *  `areas` were marked by finger on the screen. A picture that cannot be divided is opened all the same: `note` says why. */
export function open(picture, entry = null, areas = {}) {
  const { width, height, step, data } = picture, parts = [], regions = { ...entry?.regions, ...regionsOf(areas, picture) };
  let note = "";
  if (entry && (entry.size[0] !== width || entry.size[1] !== height)) no("등록된 크기와 원본의 크기가 다릅니다");
  for (const [name, region] of Object.entries(regions)) {
    const kept = (region.without ?? []).map(n => [n, regions[n]]);
    const outline = region.polygon ?? null, [cx, cy, a, b] = region.ellipse ?? [];
    parts.push({ name, label: region.names[0], names: region.names, free: false, drawn: Object.hasOwn(areas, name), region, kept,
      box: outline ? [Math.min(...outline.map(p => p[0])), Math.min(...outline.map(p => p[1])), Math.max(...outline.map(p => p[0])), Math.max(...outline.map(p => p[1]))].map(Math.round)
        : [cx - a - region.full, cy - b - region.full, cx + a + region.full, cy + b + region.full].map(Math.round) });
  }
  let ground = entry?.ground ?? null, found = null;
  if (!entry) {
    if (step === 4) for (let i = 3; i < data.length; i += 4) if (data[i] !== 255) { note = "투명한 부분이 있는 그림이라 부분을 스스로 나누지 않았습니다"; break; }
    ground = [0, 1, 2].map(i => data[i]);
    const edge = [];
    for (let x = 0; x < width; x++) edge.push(x, (height - 1) * width + x);
    for (let y = 0; y < height; y++) edge.push(y * width, y * width + width - 1);
    const plain = edge.filter(at => ground.every((g, i) => Math.abs(data[at * step + i] - g) <= 6)).length;
    if (plain < edge.length * .97) note ||= "바탕이 한 가지 색이 아니어서 부분을 스스로 나누지 않았습니다";
    if (note) ground = null;
  }
  if (ground) {
    found = shapes(picture, ground);
    const islands = entry ? Object.entries(entry.islands ?? {}).map(([name, i]) => ({ name, names: i.names, limit: i.box }))
      : found.list.filter(s => s.area >= width * height * .0002).sort((a, b) => b.area - a.area).slice(0, 12)
        .sort((a, b) => a.box[1] - b.box[1] || a.box[0] - b.box[0]).map((s, i) => ({ name: `part${i + 1}`, names: [`요소 ${i + 1}`, `${i + 1}번`], own: [s] }));
    const taken = new Set(), area = b => (b[2] - b[0]) * (b[3] - b[1]);
    for (const island of islands.slice().sort((a, b) => a.limit ? area(a.limit) - area(b.limit) : 0)) { // the smaller part first: a bar inside a letter is not the letter
      island.own ??= found.list.filter(s => !taken.has(s.id) && within(s.box, island.limit));
      if (!island.own.length) no(`'${island.names[0]}' 부분을 원본에서 찾지 못했습니다`);
      island.own.forEach(s => taken.add(s.id));
    }
    for (const { name, names, own } of islands) parts.push({ name, label: names[0], names, free: true, ids: new Set(own.map(s => s.id)), box: joined(own.map(s => s.box)), pieces: columns(own) });
  }
  if (!parts.length) note ||= "나눌 모양을 찾지 못했습니다";
  return { picture, ground, label: found?.label ?? null, parts, note };
}

// --- Areas marked by finger ----------------------------------------------------------------------------------------------
// An area is an outline in whole pixels, written "x.y.x.y…": short enough for the address of an approval.

const POINTS = 240;
/** The areas as regions, or a refusal: they also arrive in an issue. */
export function regionsOf(areas, { width, height }) {
  if (!areas || typeof areas !== "object" || Array.isArray(areas) || Object.keys(areas).length > 12) no("영역 목록이 아닙니다");
  return Object.fromEntries(Object.entries(areas).map(([name, area]) => {
    if (!/^area\d{1,3}$/.test(name) || !nameable(area?.label) || typeof area.line !== "string" || !/^\d{1,5}(\.\d{1,5}){5,2399}$/.test(area.line)) no("영역의 형식이 올바르지 않습니다");
    const n = area.line.split(".").map(Number), polygon = [];
    if (n.length % 2) no("영역의 형식이 올바르지 않습니다");
    for (let i = 0; i < n.length; i += 2) { if (n[i] > width || n[i + 1] > height) no("영역이 그림 밖에 있습니다"); polygon.push([n[i], n[i + 1]]); }
    return [name, { names: [area.label, ...(area.label === `영역 ${name.slice(4)}` ? [`${name.slice(4)}번 영역`] : [])], polygon }];
  }));
}
export const nameable = text => typeof text === "string" && /^[가-힣A-Za-z0-9](?:[가-힣A-Za-z0-9 ]{0,10}[가-힣A-Za-z0-9])?$/.test(text);

/** What is marked: everything like the colour under each touch and joined to it, and everything inside each drawn loop. */
export function mark({ width, height, step, data }, seeds, loops, reach) {
  const mask = new Uint8Array(width * height), queue = new Int32Array(width * height), soft = Math.max(1, Math.round(Math.max(width, height) / 800));
  for (const [x, y] of seeds) {
    const seen = new Uint8Array(mask.length), start = Math.min(height - 1, Math.max(0, Math.floor(y))) * width + Math.min(width - 1, Math.max(0, Math.floor(x)));
    const own = [0, 1, 2].map(k => data[start * step + k]), like = at => Math.max(Math.abs(data[at * step] - own[0]), Math.abs(data[at * step + 1] - own[1]), Math.abs(data[at * step + 2] - own[2])) <= reach;
    let head = 0, tail = 0;
    queue[tail++] = start; seen[start] = 1;
    while (head < tail) {
      const at = queue[head++], u = at % width;
      mask[at] = 1;
      for (const next of [u ? at - 1 : -1, u < width - 1 ? at + 1 : -1, at - width, at + width]) if (next >= 0 && next < mask.length && !seen[next] && like(next)) { seen[next] = 1; queue[tail++] = next; }
    }
  }
  if (seeds.length) for (let ring = 0; ring < soft; ring++) { // the soft edge belongs to it
    const was = mask.slice();
    for (let at = 0; at < mask.length; at++) if (!was[at]) { const u = at % width; if ((u && was[at - 1]) || (u < width - 1 && was[at + 1]) || was[at - width] || was[at + width]) mask[at] = 1; }
  }
  for (const loop of loops) {
    if (loop.length < 3) continue;
    const row = new Uint8Array(width), top = Math.max(0, Math.floor(Math.min(...loop.map(p => p[1])))), end = Math.min(height, Math.ceil(Math.max(...loop.map(p => p[1]))));
    for (let y = top; y < end; y++) { scan(loop, y, 0, row); for (let x = 0; x < width; x++) if (row[x] >= 8) mask[y * width + x] = 1; }
  }
  return mask;
}

/** The outline of a mask, holes included, as one line of at most `most` corners. "" when nothing is marked. */
export function outline(mask, width, height, most = POINTS) {
  const on = (x, y) => x >= 0 && y >= 0 && x < width && y < height && mask[y * width + x] === 1, wide = width + 1, out = new Map();
  const edge = (x1, y1, x2, y2) => { const from = y1 * wide + x1, to = y2 * wide + x2; if (out.has(from)) out.get(from).push(to); else out.set(from, [to]); };
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (!mask[y * width + x]) continue;
    if (!on(x, y - 1)) edge(x, y, x + 1, y);
    if (!on(x + 1, y)) edge(x + 1, y, x + 1, y + 1);
    if (!on(x, y + 1)) edge(x + 1, y + 1, x, y + 1);
    if (!on(x - 1, y)) edge(x, y + 1, x, y);
  }
  const size = loop => { let sum = 0, [a, b] = loop.at(-1); for (const [c, d] of loop) { sum += a * d - c * b; [a, b] = [c, d]; } return Math.abs(sum) / 2; };
  let loops = [];
  for (const start of out.keys()) {
    while (out.get(start)?.length) {
      const loop = [];
      let at = start;
      do { loop.push([at % wide, Math.floor(at / wide)]); at = out.get(at).pop(); } while (at !== start);
      loops.push(loop);
    }
  }
  loops = loops.map(l => [size(l), l]).filter(([s]) => s >= 6).sort((a, b) => b[0] - a[0]).map(([, l]) => l);
  if (!loops.length) return "";
  for (let slack = .8; ; slack *= 1.35) {
    const thin = loops.map(l => thinned(l, slack)).filter(l => l.length >= 3 && size(l) >= slack * slack * 4);
    if (!thin.length) return "";
    const [home, ...others] = thin, line = home.slice();
    if (others.length) line.push(home[0]);
    others.forEach((l, i) => { line.push(...l, l[0]); if (i < others.length - 1) line.push(home[0]); }); // there and back on one line: it encloses nothing
    if (line.length <= most) return line.flat().join(".");
  }
}
/** Leaves out corners that are closer than `slack` to the straight line between the others. */
function thinned(loop, slack) {
  let far = 0, best = -1;
  loop.forEach(([x, y], i) => { const d = Math.hypot(x - loop[0][0], y - loop[0][1]); if (d > best) { best = d; far = i; } });
  const keep = new Uint8Array(loop.length + 1), list = [...loop, loop[0]], todo = [[0, far], [far, loop.length]];
  keep[0] = keep[far] = 1;
  while (todo.length) {
    const [a, b] = todo.pop(), [x1, y1] = list[a], [x2, y2] = list[b], long = Math.hypot(x2 - x1, y2 - y1) || 1;
    let most = slack, at = -1;
    for (let i = a + 1; i < b; i++) { const d = Math.abs((x2 - x1) * (y1 - list[i][1]) - (x1 - list[i][0]) * (y2 - y1)) / long; if (d > most) { most = d; at = i; } }
    if (at > 0) { keep[at] = 1; todo.push([a, at], [at, b]); }
  }
  return loop.filter((_, i) => keep[i]);
}

/** Letters: shapes that share a column belong together, like the dot and the stem of an i. */
function columns(own) {
  const out = [];
  for (const s of own.slice().sort((a, b) => a.box[0] - b.box[0])) {
    const last = out.at(-1);
    if (last && s.box[0] < last.right) { last.ids.add(s.id); last.right = Math.max(last.right, s.box[2]); } else out.push({ ids: new Set([s.id]), right: s.box[2] });
  }
  return out.map(p => p.ids);
}

/** The difference of a shape from the ground. Added to plain ground anywhere, it is the shape again, soft edge included. */
function lift({ picture: { width, height, step, data }, label, ground }, ids, from = data) {
  let box = [width, height, 0, 0];
  for (let at = 0; at < label.length; at++) if (ids.has(label[at])) { const x = at % width, y = (at - x) / width; box = joined([box, [x, y, x + 1, y + 1]]); }
  const w = box[2] - box[0], h = box[3] - box[1], d = new Float32Array(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const at = (y + box[1]) * width + x + box[0];
    if (ids.has(label[at])) for (let i = 0; i < 3; i++) d[(y * w + x) * 3 + i] = from[at * step + i] - ground[i];
  }
  return { x: box[0], y: box[1], w, h, d };
}
const force = (d, i) => Math.abs(d[i]) + Math.abs(d[i + 1]) + Math.abs(d[i + 2]);

/** The one colour of a shape, or null when it has several. */
function plain({ d }) {
  let most = 0;
  for (let i = 0; i < d.length; i += 3) most = Math.max(most, force(d, i));
  const sum = [0, 0, 0];
  let n = 0;
  for (let i = 0; i < d.length; i += 3) if (force(d, i) > most * .8) { n++; for (let k = 0; k < 3; k++) sum[k] += d[i + k]; }
  const mean = sum.map(v => v / n), size = mean.reduce((s, v) => s + v * v, 0);
  let all = 0, good = 0;
  for (let i = 0; i < d.length; i += 3) {
    if (force(d, i) < PART) continue;
    const along = (d[i] * mean[0] + d[i + 1] * mean[1] + d[i + 2] * mean[2]) / size;
    all++;
    good += Math.max(...mean.map((m, k) => Math.abs(d[i + k] - m * along))) < 24 && along > 0;
  }
  return good > all * .97 ? { mean, size } : null;
}

/** Thicker or thinner by `by` pixels on every side. Half a pixel is the middle between two whole ones. New pixels get `color`. */
function thicken(layer, by, color) {
  const far = Math.ceil(Math.abs(by)), low = Math.floor(Math.abs(by)), pad = by > 0 ? far : 0, w = layer.w + 2 * pad, h = layer.h + 2 * pad;
  const src = new Float32Array(w * h * 3), cover = new Float32Array(w * h), solid = force(color, 0) * .9;
  for (let y = 0; y < layer.h; y++) src.set(layer.d.subarray(y * layer.w * 3, (y + 1) * layer.w * 3), ((y + pad) * w + pad) * 3);
  for (let at = 0; at < cover.length; at++) { const c = force(src, at * 3) / solid; cover[at] = c > 1 ? 1 : c < .05 ? 0 : c; }
  const run = reach => {
    if (!reach) return cover;
    const spots = [], out = cover.slice(), end = by > 0 ? 1 : 0;
    for (let j = -reach; j <= reach; j++) for (let i = -reach; i <= reach; i++) if ((i || j) && i * i + j * j <= (reach + .3) ** 2) spots.push([i, j]);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let best = cover[y * w + x];
      for (const [i, j] of spots) {
        if (best === end) break;
        const u = x + i, v = y + j, value = u < 0 || v < 0 || u >= w || v >= h ? 0 : cover[v * w + u];
        if (by > 0 ? value > best : value < best) best = value;
      }
      out[y * w + x] = best;
    }
    return out;
  };
  const a = run(low), b = low === far ? a : run(far), d = src;
  for (let at = 0; at < cover.length; at++) {
    const now = (a[at] + b[at]) / 2;
    if (now === cover[at]) continue; // the inside keeps its own shades
    for (let k = 0; k < 3; k++) d[at * 3 + k] = by > 0 ? color[k] * now : d[at * 3 + k] * now / cover[at];
  }
  return { x: layer.x - pad, y: layer.y - pad, w, h, d };
}

/** Bigger or smaller around the middle. */
function resize(layer, percent) {
  const by = percent / 100;
  const line = (n) => {
    const size = Math.max(1, Math.round(n * by)), wide = Math.max(1, 1 / by), out = [];
    for (let i = 0; i < size; i++) {
      const middle = (i + .5) * n / size - .5, list = [];
      let sum = 0;
      for (let j = Math.ceil(middle - wide); j <= Math.floor(middle + wide); j++) {
        const part = 1 - Math.abs(j - middle) / wide;
        if (part <= 0) continue;
        sum += part;
        if (j >= 0 && j < n) list.push([j, part]);
      }
      out.push(list.map(([j, part]) => [j, part / sum]));
    }
    return out;
  };
  const across = line(layer.w), down = line(layer.h), w = across.length, h = down.length, half = new Float32Array(w * layer.h * 3), d = new Float32Array(w * h * 3);
  for (let y = 0; y < layer.h; y++) for (let x = 0; x < w; x++) for (const [j, part] of across[x]) for (let k = 0; k < 3; k++) half[(y * w + x) * 3 + k] += layer.d[(y * layer.w + j) * 3 + k] * part;
  for (let y = 0; y < h; y++) for (const [j, part] of down[y]) for (let i = 0; i < w * 3; i++) d[y * w * 3 + i] += half[j * w * 3 + i] * part;
  return { x: Math.round(layer.x + (layer.w - w) / 2), y: Math.round(layer.y + (layer.h - h) / 2), w, h, d };
}

/** Makes the picture from the original and the numbers. `allowed` marks every pixel that was permitted to change. */
export function render(design, wanted) {
  const { picture, ground, label, parts } = design, recipe = clean(wanted, parts), { width, height, step } = picture;
  const data = picture.data.slice(), allowed = new Uint8Array(width * height), boxes = {};
  const set = name => recipe[name];
  for (const part of parts.filter(p => !p.free && set(p.name))) {
    // As in design_edit.py: a part in front keeps its own colour unless it is changed the same way in the same step.
    const same = n => JSON.stringify(set(n)) === JSON.stringify(set(part.name));
    if (parts.some(p => p !== part && !p.free && same(p.name) && parts.indexOf(p) < parts.indexOf(part))) continue; // done together with the first one
    const group = parts.filter(p => !p.free && same(p.name)), names = group.map(p => p.name).join();
    let weights = design.shaded?.names === names ? design.shaded.weights : null; // the same part again, while a colour is being chosen
    if (!weights) {
      weights = new Float64Array(allowed.length);
      for (const one of group) {
        const own = shade(picture, one.region, one.kept.filter(([n]) => !group.some(g => g.name === n)).map(([, r]) => r));
        for (let at = 0; at < own.length; at++) if (own[at] > weights[at]) weights[at] = own[at];
      }
      design.shaded = { names, weights };
    }
    for (let at = 0; at < weights.length; at++) if (weights[at]) allowed[at] = 1;
    tint(data, step, weights, set(part.name));
  }
  const moving = parts.filter(p => p.free && set(p.name)), layers = [];
  for (const part of moving) {
    const { color = null, light = 0, sat = 0, thick = 0, scale = 100, dx = 0, dy = 0, space = 0 } = set(part.name);
    let from = data;
    const flat = plain(lift(design, part.ids, data));
    if (!flat && (color !== null || light || sat)) {
      from = data.slice();
      const weights = new Float64Array(allowed.length);
      for (let at = 0; at < weights.length; at++) if (part.ids.has(label[at])) weights[at] = 1;
      tint(from, step, weights, { color, light, sat });
    }
    if (thick && !flat) no(`'${part.label}'은 여러 색으로 된 모양이라 굵기를 바꿀 수 없습니다. 크기를 바꾸세요`);
    if (space && part.pieces.length < 2) no(`'${part.label}'은 한 덩어리라 글자 간격을 바꿀 수 없습니다`);
    const pieces = space ? part.pieces : [part.ids];
    let made = pieces.map((ids, i) => {
      let layer = lift(design, ids, from), goal = flat?.mean;
      if (flat && (color !== null || light || sat)) {
        goal = tone(color === null ? flat.mean.map((m, k) => m + ground[k]) : hex(PAINT[color] ?? color), light, sat).map((c, k) => c - ground[k]);
        if (Math.max(...goal.map(Math.abs)) <= PART) no("바탕과 같은 색이라 보이지 않게 됩니다");
        const d = layer.d.slice();
        for (let j = 0; j < d.length; j += 3) {
          const part = Math.min(1, Math.max(0, (d[j] * flat.mean[0] + d[j + 1] * flat.mean[1] + d[j + 2] * flat.mean[2]) / flat.size));
          for (let k = 0; k < 3; k++) d[j + k] = goal[k] * part;
        }
        layer = { ...layer, d };
      }
      if (thick) layer = thicken(layer, thick, goal);
      return { ...layer, x: layer.x + Math.round((i - (pieces.length - 1) / 2) * space) };
    });
    if (scale !== 100) {
      if (made.length > 1) made = [merge(made)]; // the letters grow as one word
      made = made.map(l => resize(l, scale));
    }
    layers.push({ part, made: made.map(l => ({ ...l, x: l.x + dx, y: l.y + dy })) });
    for (let at = 0; at < label.length; at++) if (part.ids.has(label[at])) allowed[at] = 1;
  }
  for (const part of moving) for (let at = 0; at < label.length; at++) if (part.ids.has(label[at])) for (let k = 0; k < 3; k++) data[at * step + k] = ground[k];
  const used = new Uint8Array(moving.length ? allowed.length : 0);
  for (const { part, made } of layers) {
    let box = null, full = false;
    for (const l of made) for (let y = 0; y < l.h; y++) for (let x = 0; x < l.w; x++) {
      const i = (y * l.w + x) * 3, strong = Math.max(Math.abs(l.d[i]), Math.abs(l.d[i + 1]), Math.abs(l.d[i + 2]));
      if (strong < .5) continue;
      const u = l.x + x, v = l.y + y, at = v * width + u;
      if (u < 0 || v < 0 || u >= width || v >= height) { if (strong > PART) no(`'${part.label}'이 그림 밖으로 나갑니다. 덜 움직이거나 줄이세요`); continue; }
      const busy = used[at] || Math.max(...[0, 1, 2].map(k => Math.abs(data[at * step + k] - ground[k]))) > PART;
      if (strong > PART) {
        if (busy) no(`'${part.label}'이 다른 부분과 겹칩니다. 덜 움직이거나 줄이세요`);
        full = true;
        box = box ? joined([box, [u, v, u + 1, v + 1]]) : [u, v, u + 1, v + 1];
      }
      allowed[at] = 1;
      for (let k = 0; k < 3; k++) data[at * step + k] = round(byte(data[at * step + k] + l.d[i + k]));
    }
    if (!full) no(`'${part.label}'이 모두 사라집니다. 덜 얇게 하세요`);
    for (const l of made) for (let y = 0; y < l.h; y++) for (let x = 0; x < l.w; x++) {
      const i = (y * l.w + x) * 3, u = l.x + x, v = l.y + y;
      if (Math.max(Math.abs(l.d[i]), Math.abs(l.d[i + 1]), Math.abs(l.d[i + 2])) > PART && u >= 0 && v >= 0 && u < width && v < height) used[v * width + u] = 1;
    }
    boxes[part.name] = box;
  }
  return { picture: { width, height, step, data }, allowed, recipe, before: Object.fromEntries(parts.map(p => [p.name, p.box])), boxes: Object.fromEntries(parts.map(p => [p.name, boxes[p.name] ?? p.box])) };
}
/** What `name` will look like, smaller and quicker, while its colour is still being chosen (#300). Never saved: the choice itself is rendered in full. */
export function sketch(design, wanted, name, most = 640) {
  const { width, height, step } = design.picture, by = Math.ceil(Math.max(width, height) / most), recipe = clean(wanted, design.parts), part = design.parts.find(p => p.name === name), { [name]: own, ...rest } = recipe;
  if (by < 2 || part.free || !own) return render(design, recipe);
  const key = JSON.stringify([name, rest]);
  if (design.sketch?.key !== key) {
    const from = render(design, rest).picture.data, full = shade(design.picture, part.region, part.kept.map(([, r]) => r)), w = Math.ceil(width / by), h = Math.ceil(height / by), data = new Uint8Array(w * h * step), weights = new Float64Array(w * h);
    for (let y = 0, at = 0; y < h; y++) for (let x = 0; x < w; x++, at++) {
      const old = y * by * width + x * by;
      weights[at] = full[old];
      for (let k = 0; k < step; k++) data[at * step + k] = from[old * step + k];
    }
    design.sketch = { key, w, h, data, weights };
  }
  const small = design.sketch, data = small.data.slice();
  tint(data, step, small.weights, own);
  return { picture: { width: small.w, height: small.h, step, data } };
}
function merge(layers) {
  const box = joined(layers.map(l => [l.x, l.y, l.x + l.w, l.y + l.h])), w = box[2] - box[0], h = box[3] - box[1], d = new Float32Array(w * h * 3);
  for (const l of layers) for (let y = 0; y < l.h; y++) for (let x = 0; x < l.w; x++) for (let k = 0; k < 3; k++) {
    const to = ((y + l.y - box[1]) * w + x + l.x - box[0]) * 3 + k, value = l.d[(y * l.w + x) * 3 + k];
    if (Math.abs(value) > Math.abs(d[to])) d[to] = value; // two soft edges in one place: the stronger one
  }
  return { x: box[0], y: box[1], w, h, d };
}

/** The registration of a result, so that the next edit can begin from it. Regions move with the shape they lie on. */
export function follow(entry, done, areas = {}) {
  const next = structuredClone({ ...entry, regions: { ...entry.regions, ...regionsOf(areas, done.picture) } }), size = [done.picture.width, done.picture.height];
  next.sha256 = done.sha256;
  delete next.pixels; // the result is a PNG and needs no copy
  const old = done.before;
  for (const [name, island] of Object.entries(next.islands ?? {})) {
    const b = done.boxes[name];
    island.box = [Math.max(0, b[0] - 4), Math.max(0, b[1] - 4), Math.min(size[0], b[2] + 4), Math.min(size[1], b[3] + 4)];
  }
  for (const [name, region] of Object.entries(next.regions)) {
    const own = old[name], on = Object.keys(next.islands ?? {}).find(n => within(own, old[n]));
    if (!on || JSON.stringify(old[on]) === JSON.stringify(done.boxes[on])) continue;
    const a = old[on], b = done.boxes[on], by = (b[2] - b[0]) / (a[2] - a[0]), tidy = v => Math.round(v * 100) / 100;
    const x = v => tidy(b[0] + (v - a[0]) * by), y = v => tidy(b[1] + (v - a[1]) * (b[3] - b[1]) / (a[3] - a[1])), move = list => list.map(([u, v]) => [x(u), y(v)]);
    for (const key of ["polygon", "behind"]) if (region[key]) region[key] = move(region[key]);
    if (region.ellipse) region.ellipse = [x(region.ellipse[0]), y(region.ellipse[1]), tidy(region.ellipse[2] * by), tidy(region.ellipse[3] * by)];
    for (const key of ["full", "fade"]) if (region[key]) region[key] = tidy(region[key] * by);
    if (region.stroke) region.stroke = region.stroke.map(v => tidy(v * by));
  }
  return next;
}

/** Counts what differs, by comparing every pixel. One pixel outside means that the result may not be used. */
export function guard(before, after, allowed) {
  if (before.width !== after.width || before.height !== after.height || before.step !== after.step) return { ok: false, inside: 0, outside: before.width * before.height };
  let inner = 0, outer = 0;
  for (let at = 0; at < allowed.length; at++) {
    for (let k = 0; k < before.step; k++) if (before.data[at * before.step + k] !== after.data[at * before.step + k]) { if (allowed[at]) inner++; else outer++; break; }
  }
  return { ok: outer === 0, inside: inner, outside: outer };
}

/** The finished file. What is checked is the file, read back, not the picture in memory. */
export async function finish(design, recipe) {
  const made = render(design, recipe), bytes = encode(made.picture), check = guard(design.picture, await decode(bytes), made.allowed);
  if (!check.ok) no("지정하지 않은 부분이 바뀌었습니다. 이 결과는 쓰지 않습니다");
  if (!check.inside) no("바뀐 것이 없습니다");
  return { ...made, bytes, check, sha256: await digest(bytes) };
}
