// The colours of DESIGN STUDIO (#300): palettes, reading a HEX code, and the wheel. Nothing here is stored or sent.
import { PAINT } from "./studio-engine.js";
import { el, svg } from "./dom.js";

/** [value, name]. The basic ones keep their names as values: on a shaded part they only turn the hue, as they always did. */
export const PALETTES = {
  basic: ["기본", [["red", "빨강"], ["orange", "주황"], ["yellow", "노랑"], ["green", "초록"], ["cyan", "청록"], ["blue", "파랑"], ["navy", "네이비"], ["purple", "보라"], ["pink", "분홍"], ["black", "검정"], ["gray", "회색"], ["white", "흰색"]]],
  pastel: ["파스텔", [["#f6b8b3", "파스텔 빨강"], ["#ffd8b8", "살구색"], ["#fdf1b0", "파스텔 노랑"], ["#d9efb4", "연두"], ["#bfe3c0", "파스텔 초록"], ["#b8ead6", "민트"], ["#b5e6e8", "파스텔 청록"], ["#b9cdf5", "파스텔 파랑"], ["#c3c6ea", "파스텔 남색"], ["#d7c8f2", "라벤더"], ["#f8c8dc", "파스텔 분홍"], ["#d9dce0", "연한 회색"]]],
  deep: ["딥", [["#6e1423", "버건디"], ["#8f3b12", "벽돌색"], ["#8a6a00", "겨자색"], ["#55601c", "올리브"], ["#0f4d2a", "진한 초록"], ["#0b4f55", "진한 청록"], ["#0c2f6b", "진한 파랑"], ["#0a1730", "진한 남색"], ["#2c1f6b", "인디고"], ["#45196b", "진한 보라"], ["#7a1c4e", "자두색"], ["#4e2c14", "갈색"]]],
  neutral: ["뉴트럴", [["#fbf7ea", "아이보리"], ["#f3ead3", "크림색"], ["#dccbb0", "베이지"], ["#b89b74", "모래색"], ["#8b7d70", "토프"], ["#5f4c3f", "모카"], ["#eceef0", "아주 연한 회색"], ["#b4b8be", "은회색"], ["#787c83", "중간 회색"], ["#5c6066", "진한 회색"], ["#36393e", "차콜"], ["#1c1e21", "먹색"]]],
};
const NAMES = Object.fromEntries(Object.values(PALETTES).flatMap(([, list]) => list));
export const colorName = value => !NAMES[value] ? value : value in PAINT ? NAMES[value] : `${NAMES[value]} ${value}`;
export const hexOf = value => PAINT[value] ?? value;
export const isColor = value => typeof value === "string" && (Object.hasOwn(PAINT, value) || /^#[0-9a-f]{6}$/.test(value));

/** "#F80", "ff8800" and "#ff8800" become "#ff8800"; anything else null. */
export function readHex(text) {
  const code = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text.trim())?.[1].toLowerCase();
  return code ? `#${code.length === 3 ? [...code].map(c => c + c).join("") : code}` : null;
}
export const toRgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
export const fromRgb = rgb => `#${rgb.map(v => Math.round(v).toString(16).padStart(2, "0")).join("")}`;
/** Hue 0-360, saturation and value 0-100. */
export function toHsv(hex) {
  const [r, g, b] = toRgb(hex).map(v => v / 255), v = Math.max(r, g, b), d = v - Math.min(r, g, b);
  const h = !d ? 0 : v === r ? (g - b) / d : v === g ? 2 + (b - r) / d : 4 + (r - g) / d;
  return [(h * 60 + 360) % 360, v ? d / v * 100 : 0, v * 100];
}
export function fromHsv([h, s, v]) {
  const f = n => { const k = (n + h / 60) % 6; return v / 100 * (1 - s / 100 * Math.max(0, Math.min(k, 4 - k, 1))) * 255; };
  return fromRgb([f(5), f(3), f(1)]);
}

const $ = id => document.getElementById(id);
export function dot(value, pressed, press) {
  const one = el("button", { type: "button", className: "dot" }, svg("svg", { viewBox: "0 0 30 30", "aria-hidden": "true" }, svg("circle", { cx: 15, cy: 15, r: 13, fill: hexOf(value) })));
  one.dataset.color = value;
  one.setAttribute("aria-label", colorName(value));
  one.setAttribute("aria-pressed", String(pressed));
  one.addEventListener("click", () => press(value));
  return one;
}

/** The fixed fields of studio.html. `preview` while a finger moves, `cancel` if that is broken off, `pick` once for each finished choice. */
export function picker({ preview, cancel, pick, love, wrong }) {
  let hsv = [0, 85, 78], value = null, tab = "basic", held = false, recent = [], loved = [];
  const wheel = $("wheel"), pen = wheel.getContext("2d"), size = wheel.width, middle = size / 2, reach = middle - 4;
  const now = () => fromHsv(hsv);

  // The wheel is drawn once for each brightness: the angle is the hue, the distance from the middle the saturation.
  function paint() {
    const image = pen.createImageData(size, size), light = Math.max(hsv[2], 25); // darker than this nothing could be told apart
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const dx = x + .5 - middle, dy = y + .5 - middle, away = Math.hypot(dx, dy), h = (Math.atan2(dy, dx) * 180 / Math.PI + 360) % 360 / 60, s = Math.min(1, away / reach), at = (y * size + x) * 4;
      [5, 3, 1].forEach((n, i) => { const k = (n + h) % 6; image.data[at + i] = light * 2.55 * (1 - s * Math.max(0, Math.min(k, 4 - k, 1))); });
      image.data[at + 3] = 255 * Math.max(0, Math.min(1, reach + 1 - away));
    }
    pen.putImageData(image, 0, 0);
    const turn = hsv[0] * Math.PI / 180, far = hsv[1] / 100 * reach;
    for (const [color, width] of [["#1d1d1f", 7], ["#ffffff", 3]]) {
      pen.beginPath(); pen.arc(middle + Math.cos(turn) * far, middle + Math.sin(turn) * far, 12, 0, 7);
      pen.strokeStyle = color; pen.lineWidth = width; pen.stroke();
    }
  }
  function show() {
    const hex = now(), rgb = toRgb(hex);
    paint();
    $("new-color").setAttribute("fill", hex);
    ["hue", "vivid", "bright"].forEach((id, i) => { $(id).value = Math.round(hsv[i]); $(`${id}-now`).textContent = `${Math.round(hsv[i])}${i ? "%" : "°"}`; });
    if (document.activeElement !== $("hex")) $("hex").value = hex;
    ["r", "g", "b"].forEach((id, i) => { $(`rgb-${id}`).value = rgb[i]; });
    const own = value && hexOf(value) === hex ? value : hex, kept = loved.includes(own);
    $("love").setAttribute("aria-pressed", String(kept));
    $("love").textContent = kept ? "★ 즐겨찾기 빼기" : "☆ 즐겨찾기";
    $("love").onclick = () => love(own);
  }
  function swatches() {
    const press = one => pick(one === value ? null : one);
    $("palette").replaceChildren(...PALETTES[tab][1].map(([one]) => dot(one, one === value, press)));
    for (const [id, list] of [["recent", recent], ["loved", loved]]) {
      $(`${id}-line`).hidden = !list.length;
      $(id).replaceChildren(...list.map(one => dot(one, one === value, press)));
    }
    for (const one of $("palettes").children) one.setAttribute("aria-pressed", String(one.dataset.tab === tab));
  }
  const move = next => { hsv = next; show(); preview(now()); }, done = () => { held = false; pick(now()); };

  $("palettes").replaceChildren(...Object.entries(PALETTES).map(([name, [label]]) => {
    const one = el("button", { type: "button" }, label);
    one.dataset.tab = name;
    one.addEventListener("click", () => { tab = name; swatches(); });
    return one;
  }));
  const at = event => {
    const box = wheel.getBoundingClientRect(), dx = (event.clientX - box.left) / box.width * size - middle, dy = (event.clientY - box.top) / box.height * size - middle;
    return [Math.hypot(dx, dy), [(Math.atan2(dy, dx) * 180 / Math.PI + 360) % 360, Math.min(100, Math.hypot(dx, dy) / reach * 100), hsv[2]]];
  };
  wheel.addEventListener("pointerdown", event => {
    const [away, next] = at(event);
    if (!event.isPrimary || away > middle) return;
    wheel.setPointerCapture(event.pointerId);
    held = true;
    move(next[2] < 25 ? [next[0], next[1], 80] : next); // from black no hue could be seen
  });
  wheel.addEventListener("pointermove", event => { if (held && event.isPrimary && wheel.hasPointerCapture(event.pointerId)) move(at(event)[1]); });
  wheel.addEventListener("pointerup", event => { if (held && event.isPrimary) done(); });
  wheel.addEventListener("pointercancel", event => { if (held && event.isPrimary) { held = false; cancel(); } });
  ["hue", "vivid", "bright"].forEach((id, i) => {
    $(id).addEventListener("input", () => { held = true; const next = [...hsv]; next[i] = $(id).valueAsNumber; move(next); });
    $(id).addEventListener("change", done);
  });
  // Leaving the field applies the code, as in the number fields. The button is what one looks for, and it leaves the field too.
  let early = false, sent = null;
  const send = hex => { sent = hex; hsv = toHsv(hex); show(); return pick(hex); };
  $("hex").addEventListener("input", () => { if ($("hex").value.replace("#", "").trim().length === 6 && readHex($("hex").value)) { early = true; move(toHsv(readHex($("hex").value))); } });
  $("hex").addEventListener("change", () => {
    const hex = readHex($("hex").value);
    if (hex) { early = false; $("hex").value = hex; return send(hex); }
    return wrong("HEX는 0-9와 A-F로 된 여섯 자리나 세 자리입니다. 예: #FF8800");
  });
  $("hex").addEventListener("blur", () => { if (early) { early = false; cancel(); } $("hex").value = now(); });
  $("hex").addEventListener("keydown", event => { if (event.key === "Enter") { event.preventDefault(); $("hex").blur(); } }); // closes the keyboard, so that the result can be seen
  $("hex-go").addEventListener("click", () => { if (now() !== sent) send(now()); });
  for (const id of ["r", "g", "b"]) $(`rgb-${id}`).addEventListener("change", () => {
    const rgb = ["r", "g", "b"].map(c => $(`rgb-${c}`).valueAsNumber);
    if (rgb.some(v => !Number.isInteger(v) || v < 0 || v > 255)) { show(); return wrong("RGB는 0부터 255까지의 정수입니다"); }
    return send(fromRgb(rgb));
  });
  $("plain").addEventListener("click", () => pick(null));

  /** What the picture has now. A finger on the wheel is not disturbed. */
  return (next, colors) => {
    ({ recent, loved } = colors);
    if (!held) {
      value = next; sent = next && hexOf(next);
      if (next && hexOf(next) !== now()) { const to = toHsv(hexOf(next)); hsv = to[1] ? to : [hsv[0], to[1], to[2]]; } // a grey keeps the hue of the wheel
    }
    $("plain").disabled = !next;
    show(); swatches();
  };
}
