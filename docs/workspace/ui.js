/** Text always goes in as text, never as HTML. */
export function el(tag, attributes = {}, ...inside) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  node.append(...inside.flat().filter(x => x != null));
  return node;
}
export const soft = text => el("span", { class: "soft" }, text);
export const badge = ([word, colour]) => el("span", { class: `badge ${colour}` }, word);
