/** Text always goes in as text, never as HTML. Functions become listeners. */
export function el(tag, attributes = {}, ...inside) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attributes)) {
    if (typeof value === "function") node.addEventListener(key, value);
    else if (value === true) node.setAttribute(key, "");
    else if (value !== false && value != null) node.setAttribute(key, value);
  }
  node.append(...inside.flat().filter(x => x != null && x !== false));
  return node;
}
export const soft = text => el("p", { class: "soft" }, text);
export const badge = (text, colour = "") => el("span", { class: `badge ${colour}` }, text);
export const button = (text, click, look = "") => el("button", { type: "button", class: look, click }, text);
export const field = (name, input) => el("label", {}, name, input);
export const pick = (name, choices, value, extra = {}) => el("select", { name, ...extra },
  Object.entries(choices).map(([key, text]) => el("option", { value: key, selected: key === value }, text)));
export const when = at => new Date(at).toLocaleString("ko-KR", { dateStyle: "medium", timeStyle: "short" });

export function download(blob, name) {
  const url = URL.createObjectURL(blob);
  el("a", { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Smaller, and without what the camera wrote into the file (place, time, device). */
export async function shrink(file, side = 1600) {
  let picture;
  try { picture = await createImageBitmap(file); } catch { throw new Error("읽을 수 없는 사진입니다. JPG나 PNG로 다시 시도하세요"); }
  const scale = Math.min(1, side / Math.max(picture.width, picture.height));
  const canvas = el("canvas", { width: Math.round(picture.width * scale), height: Math.round(picture.height * scale) });
  canvas.getContext("2d").drawImage(picture, 0, 0, canvas.width, canvas.height);
  picture.close();
  const blob = await new Promise(done => canvas.toBlob(done, "image/jpeg", .82));
  if (!blob) throw new Error("사진을 줄이지 못했습니다");
  return blob;
}
