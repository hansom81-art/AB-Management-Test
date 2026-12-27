// Makes the picture of a DESIGN STUDIO edit again, with the very code the phone used (#250). Called by design_studio.py.
// node scripts/design_render.mjs 원본.png '{"wordmark":{"dy":10}}' 결과.png
import fs from "node:fs";
import { Refused, decode, digest, finish, follow, open } from "../docs/dashboard/studio-engine.js";

const [original, recipe, target] = process.argv.slice(2), book = JSON.parse(fs.readFileSync(new URL("../design/regions.json", import.meta.url), "utf8"));
try {
  const bytes = fs.readFileSync(original), sha = await digest(bytes), entry = Object.values(book).find(e => e.sha256 === sha);
  if (!entry) throw new Refused("이 원본의 부분이 등록되지 않았습니다");
  const done = await finish(open(await decode(bytes), entry), JSON.parse(recipe));
  const next = follow(entry, done);
  open(done.picture, next); // refuses if a part could not be found in the result
  fs.writeFileSync(target, done.bytes, { flag: "wx" }); // never over an existing file
  const all = Object.entries(done.boxes).filter(([name]) => entry.islands[name]).map(([, b]) => b);
  console.log(JSON.stringify({ sha256: done.sha256, recipe: done.recipe, ...done.check, entry: next, icon: entry.icon ?? null, boxes: done.boxes,
    union: [0, 1, 2, 3].map(i => Math[i < 2 ? "min" : "max"](...all.map(b => b[i]))) }));
} catch (error) {
  if (!(error instanceof Refused) && error.code !== "EEXIST") throw error;
  console.error(`거부: ${error.message}`);
  process.exit(2);
}
