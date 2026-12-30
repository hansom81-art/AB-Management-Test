// A QR code of the start address, drawn here so that the address is sent to no other service. One size only: version 10, level L,
// up to 271 bytes, which holds any such address. ISO/IEC 18004. Read back by a real decoder in tests/test_staff_gate.py.
const SIZE = 57, BLOCKS = [68, 68, 69, 69], EC = 18, FORMAT = 0b111011111000100, VERSION = 0b001010010011010011; // level L with mask 0; version 10
const EXP = [], LOG = [];
for (let i = 0, x = 1; i < 255; i++) { EXP[i] = x; LOG[x] = i; x = (x << 1) ^ (x & 128 ? 0x11d : 0); }
const mul = (a, b) => (a && b ? EXP[(LOG[a] + LOG[b]) % 255] : 0);
const generator = Array.from({ length: EC }).reduce((g, _, i) => [...g, 0].map((c, k) => c ^ (k ? mul(g[k - 1], EXP[i]) : 0)), [1]);
function check(data) {
  const rest = [...data, ...Array(EC).fill(0)];
  for (let i = 0; i < data.length; i++) { const f = rest[i]; generator.forEach((g, k) => { rest[i + k] ^= mul(g, f); }); }
  return rest.slice(data.length);
}

/** Rows of true (dark) and false. */
export function qr(text) {
  const bytes = [...new TextEncoder().encode(text)], total = BLOCKS.reduce((a, b) => a + b);
  if (bytes.length > 271) throw new Error("too long");
  const bits = `0100${bytes.length.toString(2).padStart(16, "0")}${bytes.map(b => b.toString(2).padStart(8, "0")).join("")}0000`;
  const words = bits.match(/.{1,8}/g).map(w => parseInt(w.padEnd(8, "0"), 2));
  for (let pad = 0xec; words.length < total; pad ^= 0xec ^ 0x11) words.push(pad);
  let at = 0;
  const data = BLOCKS.map(n => words.slice(at, at += n)), checks = data.map(check), out = [];
  for (let i = 0; i < 69; i++) for (const d of data) if (i < d.length) out.push(d[i]);
  for (let i = 0; i < EC; i++) for (const c of checks) out.push(c[i]);

  const m = Array.from({ length: SIZE }, () => Array(SIZE).fill(null)), set = (r, c, v) => { if (r >= 0 && c >= 0 && r < SIZE && c < SIZE) m[r][c] = Boolean(v); };
  for (const [r, c] of [[0, 0], [0, SIZE - 7], [SIZE - 7, 0]]) for (let y = -1; y < 8; y++) for (let x = -1; x < 8; x++) {
    const ring = Math.max(Math.abs(y - 3), Math.abs(x - 3));
    set(r + y, c + x, ring !== 2 && ring !== 4);
  }
  for (const r of [6, 28, 50]) for (const c of [6, 28, 50]) if (m[r][c] === null) for (let y = -2; y < 3; y++) for (let x = -2; x < 3; x++) set(r + y, c + x, Math.max(Math.abs(y), Math.abs(x)) !== 1);
  for (let i = 8; i < SIZE - 8; i++) { if (m[6][i] === null) set(6, i, i % 2 === 0); if (m[i][6] === null) set(i, 6, i % 2 === 0); }
  for (let i = 0; i < 15; i++) {
    const v = (FORMAT >> i) & 1;
    if (i < 8) { set(i < 6 ? i : i + 1, 8, v); set(8, SIZE - 1 - i, v); } else { set(8, i === 8 ? 7 : 14 - i, v); set(SIZE - 15 + i, 8, v); }
  }
  set(SIZE - 8, 8, true);
  for (let i = 0; i < 18; i++) { const v = (VERSION >> i) & 1, a = Math.floor(i / 3), b = SIZE - 11 + (i % 3); set(a, b, v); set(b, a, v); }
  const stream = out.map(w => w.toString(2).padStart(8, "0")).join("");
  let k = 0, up = true;
  for (let c = SIZE - 1; c > 0; c -= 2, up = !up) {
    if (c === 6) c--;
    for (let i = 0; i < SIZE; i++) for (const x of [c, c - 1]) {
      const r = up ? SIZE - 1 - i : i;
      if (m[r][x] === null) m[r][x] = (stream[k++] === "1") !== ((r + x) % 2 === 0);
    }
  }
  return m;
}
/** As one SVG path, dark on white in both colour schemes, with the quiet zone. */
export function picture(text, label) {
  const NS = "http://www.w3.org/2000/svg", svg = document.createElementNS(NS, "svg"), make = (tag, set) => { const n = document.createElementNS(NS, tag); for (const [a, v] of Object.entries(set)) n.setAttribute(a, v); svg.append(n); };
  for (const [a, v] of Object.entries({ viewBox: `0 0 ${SIZE + 8} ${SIZE + 8}`, class: "qr", role: "img", "aria-label": label, "shape-rendering": "crispEdges" })) svg.setAttribute(a, v);
  make("rect", { width: SIZE + 8, height: SIZE + 8, fill: "#fff" });
  make("path", { fill: "#000", d: qr(text).flatMap((row, r) => row.map((dark, c) => (dark ? `M${c + 4} ${r + 4}h1v1h-1z` : ""))).join("") });
  return svg;
}
