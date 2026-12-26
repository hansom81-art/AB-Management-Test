#!/usr/bin/env node
// Writes docs/status/nexus.json: the public records NEXUS starts with on a device that has none (docs/dashboard.md, #184).
// Uses the app's own reader and its own filter, so nothing gets in that the app would not also keep on a phone.
// Needs `gh`. The numbers about GitHub's limit belong to whoever runs this, so they are left out.
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { Feed } from "../docs/dashboard/feed.js";

const API = "https://api.github.com/";

async function viaGh(url) {
  if (!url.startsWith(`${API}repos/`)) throw new Error("not this repository");
  const out = execFileSync("gh", ["api", "-i", url.slice(API.length)], { maxBuffer: 1e9 }).toString();
  const end = /\r?\n\r?\n/.exec(out), head = out.slice(0, end.index).split(/\r?\n/).slice(1);
  const headers = head.map(line => /^([\w-]+): (.*)$/.exec(line)?.slice(1)).filter(Boolean)
    .filter(([name]) => /^(link|x-ratelimit-)/i.test(name));
  return new Response(out.slice(end.index + end[0].length), { headers });
}

const feed = new Feed({ fetch: viaGh });
const error = await feed.read({ runs: true });
if (error) throw error;
const { schema, data } = feed.pack();
const target = new URL("../docs/status/nexus.json", import.meta.url);
writeFileSync(target, `${JSON.stringify({ schema, data })}\n`);
console.log(`docs/status/nexus.json: 이슈와 PR ${data.issues.length}건, 기록 ${data.comments.length}건, ${new Date(data.readAt).toISOString()} 기준`);
