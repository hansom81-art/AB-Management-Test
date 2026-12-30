// Small helpers for the screen. All text goes through textContent, never through HTML.
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key in node) node[key] = value; else node.setAttribute(key, value);
  }
  node.append(...children.filter(c => c !== null && c !== undefined));
  return node;
}
export function svg(tag, props = {}, ...children) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [key, value] of Object.entries(props)) node.setAttribute(key, value);
  node.append(...children.filter(c => c !== null && c !== undefined));
  return node;
}
const SIGN = { done: "check", run: "play", act: "alert", check: "shield", wait: "clock" };
/** The mark of a state: its colour and its own sign. The words next to it carry the meaning. */
export const tile = kind => el("span", { className: `tile k-${kind}` },
  svg("svg", { "aria-hidden": "true" }, svg("use", { href: `#i-${SIGN[kind]}` })));
export const link = (href, label) =>
  el("a", { href, target: "_blank", rel: "noopener noreferrer" }, label);
export const clock = at => new Date(at).toLocaleString("ko-KR", {
  month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit",
  second: "2-digit", timeZone: "Asia/Seoul" });
export const heading = c => c.title.replace(/^\[(?:GPT|NEXUS)[^\]]*\]\s*/, "").replace(/(?:\s*— 조치 요청)+$/, "");
