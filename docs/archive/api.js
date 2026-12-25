// Takes the place of the private server (prototypes/video-knowledge-archive/web/api.js).
// Answers the read-only screen from demo.js and never contacts any server.
import data from "./demo.js";

export const readOnly = true;

const fold = text => String(text).normalize("NFKC").toLowerCase();

function matches(v, { q = "", category = "", tag = "", state = "" }) {
  const text = fold(JSON.stringify([v.title, v.category, v.note, v.url, v.tags, v.analysis]));
  return fold(q).split(/\s+/).every(w => text.includes(w)) && (!category || v.category === category)
    && (!tag || v.tags.includes(tag)) && (!state || v.state === state);
}

export async function ask(path) {
  const [where, query] = path.split("?"), id = where.split("/")[1];
  if (!id) return { ...data, videos: data.videos.filter(v => matches(v, Object.fromEntries(new URLSearchParams(query)))) };
  const found = data.videos.find(v => v.id === id);
  if (!found) throw Object.assign(new Error("not_found"), { code: "not_found" });
  return { ...found, provider: data.provider };
}
