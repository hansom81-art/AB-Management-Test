// The same edits for a drawing in layers (#250). An SVG keeps its shapes apart, so nothing behind a part has to be known.
// The file comes from the user's own device: it is only ever shown as a picture, in which no script runs.
import { LIMITS, PAINT, Refused, clean, digest } from "./studio-engine.js";

const NS = "http://www.w3.org/2000/svg", SHAPE = "path,rect,circle,ellipse,line,polyline,polygon,text,tspan,use";
const no = text => { throw new Refused(text); };
const bytesOf = text => new TextEncoder().encode(text);

function parse(text) {
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) no("DOCTYPE이 있는 SVG는 다루지 않습니다");
  const page = new DOMParser().parseFromString(text, "image/svg+xml"), root = page.documentElement;
  if (root.namespaceURI !== NS || root.localName !== "svg" || page.querySelector("parsererror")) no("SVG 파일이 아니거나 손상됐습니다");
  if ([...root.querySelectorAll("*")].some(e => /^(script|foreignObject)$/i.test(e.localName) || [...e.attributes].some(a => /^on/i.test(a.name)))) no("프로그램이 들어 있는 SVG는 다루지 않습니다");
  return page;
}

export async function openSvg(bytes) {
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes), page = parse(text), ids = [...page.querySelectorAll("[id]")].map(e => e.id);
  const live = document.importNode(page.documentElement, true), hold = document.createElement("div");
  hold.className = "measure";
  hold.append(live); document.body.append(hold); // only to measure
  const parts = [];
  try {
    for (const e of live.querySelectorAll("g[id]," + SHAPE.split(",").map(s => `${s}[id]`).join(","))) {
      if (e.closest("defs,clipPath,mask,symbol,pattern") || ids.filter(i => i === e.id).length > 1) continue;
      const box = e.getBBox();
      if (!box.width && !box.height) continue;
      const label = e.getAttributeNS("http://www.inkscape.org/namespaces/inkscape", "label") || e.id;
      parts.push({ name: e.id, label, names: [...new Set([label, e.id])], free: true, box: null, middle: [box.x + box.width / 2, box.y + box.height / 2] });
    }
  } finally { hold.remove(); }
  if (!parts.length) no("이름(id)이 있는 레이어가 없습니다. 그린 프로그램에서 레이어에 이름을 붙여 저장하세요");
  return { svg: text, parts };
}

const plainly = e => new XMLSerializer().serializeToString(e.cloneNode(false));
const NUMBER = v => /^[\d.]+(px)?$/.test(v ?? "") ? parseFloat(v) : null;
export async function finishSvg(design, wanted) {
  const recipe = clean(wanted, design.parts), page = parse(design.svg), all = [...page.querySelectorAll("*")];
  const before = all.map(e => plainly(e)), allowed = new Set();
  for (const [name, set] of Object.entries(recipe)) {
    const layer = all.find(e => e.id === name), part = design.parts.find(p => p.name === name);
    for (const key of ["light", "sat", "space"]) if (set[key]) no("SVG에서는 색, 굵기, 크기, 위치를 바꿀 수 있습니다");
    const inner = [layer, ...layer.querySelectorAll("*")];
    inner.forEach(e => allowed.add(e));
    const read = (e, key) => e.style?.getPropertyValue(key) || e.getAttribute(key);
    const write = (e, key, value) => { if (e.style?.getPropertyValue(key)) e.style.setProperty(key, value); else e.setAttribute(key, value); };
    if (set.color) {
      let hits = 0;
      for (const e of inner) for (const key of ["fill", "stroke"]) {
        const value = read(e, key);
        if (!value || /^(none|transparent)$/.test(value)) continue;
        if (/^url\(/.test(value)) no(`'${part.label}'은 그라데이션을 씁니다. 단색으로 바꾸면 모양이 달라집니다`);
        write(e, key, PAINT[set.color] ?? set.color); hits++;
      }
      if (!hits) layer.setAttribute("fill", PAINT[set.color] ?? set.color);
    }
    if (set.thick) {
      const lines = inner.filter(e => NUMBER(read(e, "stroke-width")) !== null);
      if (!lines.length) no(`'${part.label}'에는 굵기가 적힌 선이 없습니다`);
      for (const e of lines) { const value = NUMBER(read(e, "stroke-width")) + set.thick; if (value <= 0) no("더 얇게 할 수 없습니다"); write(e, "stroke-width", String(value)); }
    }
    if (set.scale || set.dx || set.dy) {
      const by = (set.scale ?? 100) / 100, [x, y] = part.middle;
      layer.setAttribute("transform", `${layer.getAttribute("transform") ?? ""} translate(${x + (set.dx ?? 0)} ${y + (set.dy ?? 0)}) scale(${by}) translate(${-x} ${-y})`.trim());
    }
  }
  const changed = all.filter((e, i) => plainly(e) !== before[i]);
  if (changed.some(e => !allowed.has(e))) no("지정하지 않은 레이어가 바뀌었습니다. 이 결과는 쓰지 않습니다");
  const bytes = bytesOf(new XMLSerializer().serializeToString(page));
  return { bytes, recipe, check: { ok: true, inside: changed.length, outside: 0 }, sha256: await digest(bytes) };
}
export const SVG_KEYS = Object.keys(LIMITS).filter(k => !["light", "sat", "space"].includes(k));
