#!/usr/bin/env node
// Writes the public records NEXUS shows (docs/dashboard.md, #184 and #205). Two uses:
//   node scripts/nexus_snapshot.mjs                              docs/status/nexus.json, published together with the app
//   node scripts/nexus_snapshot.mjs --from OLD --out NEW [--full]  the shared state file, made after every change
// With --from only what changed since that file is asked for; --full also notices what was deleted.
// Uses the app's own reader and its own filter, so nothing gets in that the app would not also keep on a phone.
// Needs `gh`. The numbers about GitHub's limit belong to whoever runs this, so they are left out.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { Feed } from "../docs/dashboard/feed.js";

const API = "https://api.github.com/";
const PAGES = 50; // with a login there is room to read all of it: a phone stops after five

async function viaGh(url) {
  if (!url.startsWith(`${API}repos/`)) throw new Error("not this repository");
  const out = execFileSync("gh", ["api", "-i", url.slice(API.length)], { maxBuffer: 1e9 }).toString();
  const end = /\r?\n\r?\n/.exec(out), head = out.slice(0, end.index).split(/\r?\n/).slice(1);
  const headers = head.map(line => /^([\w-]+): (.*)$/.exec(line)?.slice(1)).filter(Boolean)
    .filter(([name]) => /^(link|x-ratelimit-)/i.test(name));
  return new Response(out.slice(end.index + end[0].length), { headers });
}

/** The next state file. Throws rather than returning something incomplete: the last good file then stays, with its own time. */
export async function snapshot({ fetch = viaGh, now = Date.now, from = null, full = false } = {}) {
  const feed = new Feed({ fetch, now, pages: PAGES }), began = now();
  if (!full && feed.begin(from)) Object.assign(feed, { fullAt: from.data.fullAt ?? 0, runsAt: 0 });
  const error = await feed.read({ runs: true });
  if (error) throw error;
  const { schema, data } = feed.pack();
  // The time at which reading began: a change that came in between must not count as included.
  const made = { schema, data: { ...data, readAt: began, fullAt: feed.fullAt } };
  if (!new Feed({ now }).begin(JSON.parse(JSON.stringify(made)))) throw new Error("the result cannot be used");
  return { made, spent: feed.spent };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { from: { type: "string" }, out: { type: "string" }, full: { type: "boolean" } } });
  const target = values.out ?? fileURLToPath(new URL("../docs/status/nexus.json", import.meta.url));
  let from = null;
  try { if (values.from && existsSync(values.from)) from = JSON.parse(readFileSync(values.from, "utf8")); } catch { /* unreadable: from the start */ }
  const { made: { schema, data }, spent } = await snapshot({ from, full: values.full });
  writeFileSync(`${target}.part`, `${JSON.stringify({ schema, data })}\n`);
  renameSync(`${target}.part`, target);
  console.log(`${target}: 이슈와 PR ${data.issues.length}건, 기록 ${data.comments.length}건, ${new Date(data.readAt).toISOString()} 기준, API ${spent}회`);
}
