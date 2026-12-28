// Compares web/model.js with what archive.py answered. Run by tests/test_firestore_app.py, which writes the cases.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { local } from "../prototypes/video-knowledge-archive/firebase/web/config.js";
import * as model from "../prototypes/video-knowledge-archive/firebase/web/model.js";

const cases = JSON.parse(readFileSync(process.env.CASES, "utf8"));
const code = async work => { try { await work(); return null; } catch (e) { return [e.code, e.where]; } };

test("the same links, names and refusals", async () => {
  for (const [url, want] of cases.links) {
    let got;
    try { const { id, url: plain } = await model.identify(url); got = [id, plain]; } catch (e) { got = e.code; }
    assert.deepEqual(got, want, String(url));
  }
  for (const [body, want] of cases.prints) assert.equal(await model.fingerprint(body), want);
  for (const [name, body, want] of cases.checks)
    assert.deepEqual(await code(() => name === "analysis" ? model.readAnalysis(body) : model.check(body, name)), want, JSON.stringify(want));
});

test("the same record on screen, from the analyses and from the list's copy", () => {
  assert.ok(cases.records.length >= 8);
  const list = cases.records.map(({ row, versions, want }) => {
    const made = model.seen(row, versions), small = model.brief(made);
    const { versions: count, ...rest } = model.view(row, made);
    assert.deepEqual({ ...rest, versions: count }, want, row.id);
    return { view: model.view(row, small), words: small.words };
  });
  for (const [asked, want] of cases.finds) {
    const { videos, ...rest } = model.find(list, asked);
    assert.deepEqual({ ids: videos.map(v => v.id), ...rest }, want, JSON.stringify(asked));
  }
});

test("connects to emulators on this computer or to nothing", () => {
  const good = { projectId: "demo-archive", auth: "127.0.0.1:9099", firestore: "localhost:8080" };
  assert.deepEqual(local(good, "localhost"), { projectId: "demo-archive", auth: "http://127.0.0.1:9099", firestore: { host: "localhost", port: 8080 } });
  const { auth, ...without } = good;
  for (const bad of [null, undefined, "x", {}, without, { ...good, projectId: "real-project" }, { ...good, projectId: "demo-" }, { ...good, projectId: ["demo-a"] },
    { ...good, auth: "identitytoolkit.googleapis.com:443" }, { ...good, firestore: "firestore.googleapis.com" }, { ...good, firestore: "127.0.0.1:8080@evil.example:1" },
    { ...good, firestore: "127x0.0.1:8080" }, { ...good, firestore: "0.0.0.0:8080" }, { ...good, firestore: "" }, { ...good, apiKey: "x" }])
    assert.equal(local(bad, "localhost"), null, JSON.stringify(bad));
  assert.equal(local(good, "archive.example"), null);
});
