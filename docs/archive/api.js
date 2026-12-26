// Takes the place of the private server (prototypes/video-knowledge-archive/web/api.js).
// Starts from demo.js and keeps changes in this page's memory only: nothing is stored, and a reload forgets it all.
import data from "./demo.js";

export const trial = true;

const videos = structuredClone(data.videos), { words, none } = data.sections;
const fold = text => String(text).normalize("NFKC").toLowerCase();
const fail = code => { throw Object.assign(new Error(code), { code }); };

/** Same rule as section() in archive.py. */
export function section(text) {
  const inside = fold(text), count = w => inside.match(new RegExp(/^[a-z]+$/.test(w) ? `(?<![a-z])${w}(?![a-z])` : w, "g"))?.length || 0;
  const [name, score] = Object.entries(words).map(([n, known]) => [n, known.reduce((sum, w) => sum + count(w), 0)])
    .reduce((best, next) => next[1] > best[1] ? next : best);
  return score ? name : none;
}

/** YouTube links only, in the forms that identify() in archive.py knows. */
export function identify(text) {
  let url;
  try { url = new URL(String(text).trim()); } catch { fail("url"); }
  const path = url.pathname.split("/").filter(Boolean), host = url.hostname.replace(/^(www|m|music)\./, "");
  const code = host === "youtu.be" ? path[0] : !["youtube.com", "youtube-nocookie.com"].includes(host) ? null
    : ["shorts", "live", "embed", "v"].includes(path[0]) ? path[1] : url.searchParams.get("v");
  if (!/^https?:$/.test(url.protocol) || !/^[\w-]{11}$/.test(code || "")) fail("url");
  return { id: `yt-${code}`, url: `https://www.youtube.com/watch?v=${code}`, tall: path[0] === "shorts" };
}

function matches(v, { q = "", category = "", tag = "", state = "" }) {
  const text = fold(JSON.stringify([v.title, v.category, v.note, v.url, v.channel, v.tags, v.analysis]));
  return fold(q).split(/\s+/).every(w => text.includes(w)) && (!category || v.category === category)
    && (!tag || v.tags.includes(tag)) && (!state || v.state === state);
}

function all(asked) {
  const score = {};
  for (const v of videos) for (const t of v.tags) score[t] = (score[t] || 0) + (v.interest || 0);
  return { ...data, videos: videos.filter(v => matches(v, asked)), total: videos.length,
    categories: [...new Set(videos.map(v => v.category))].sort(), tags: [...new Set(videos.flatMap(v => v.tags))].sort(),
    interests: Object.entries(score).filter(([, n]) => n).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([tag, n]) => ({ tag, score: n })) };
}

function add({ url, title }) {
  const { id, url: address, tall } = identify(url);
  if (videos.some(v => v.id === id)) return { id, created: false };
  const name = (title || "").trim();
  videos.unshift({ id, url: address, tall, added: new Date().toISOString(), job: "idle", error: null, state: "waiting", newer: null,
    title: name || address, named: Boolean(name), category: section(name), tags: [], note: "", interest: null, channel: "", language: "",
    versions: 0, analysis: null });
  return { id, created: true };
}

function change(v, edit) {
  if (edit.title) v.named = true;
  for (const [key, value] of Object.entries(edit)) v[key] = value ?? { interest: null, tags: [] }[key] ?? "";
  if ("category" in edit) v.chosen = Boolean(edit.category);
  const found = section([v.named ? v.title : "", ...v.tags].join("\n"));
  if (!v.chosen && (found !== none || !v.analysis)) v.category = found;
  return v;
}

export async function ask(path, method = "GET", body) {
  const [where, query] = path.split("?"), id = where.split("/")[1];
  if (!id) return method === "POST" ? add(body) : all(Object.fromEntries(new URLSearchParams(query)));
  const at = videos.findIndex(v => v.id === id);
  if (at < 0) fail("not_found");
  if (method === "PATCH") return change(videos[at], body);
  if (method === "DELETE") return videos.splice(at, 1) && {};
  return { ...videos[at], provider: data.provider, categories: [...new Set([...Object.keys(words), ...all({}).categories])].sort() };
}
