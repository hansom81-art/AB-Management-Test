// Runs the built Code.gs of the video archive against a stand-in for Google Sheets. Every account and record is made up.
const crypto = require("node:crypto"), vm = require("node:vm"), path = require("node:path"), { execFileSync } = require("node:child_process");
const FOLDER = path.join(__dirname, "../prototypes/video-knowledge-archive/sheet");
const build = () => execFileSync("python3", ["-c", "import sys; sys.path.insert(0, '.'); import build; sys.stdout.buffer.write(build.code().encode())"], { cwd: FOLDER, maxBuffer: 1e8, env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" } }).toString();
const OWNER = "owner@example.com", OTHER = "other@example.com";
const column = letters => [...letters].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);

function world(source = build()) {
  const w = { tabs: null, props: {}, locked: false, before: null, lose: false, refuse: false, calls: [], google: 0 };
  /** Only what the script made itself, as the scope drive.file has it, and only in its owner's name. */
  const book = (id, email) => { if (id !== "SYNTHETIC" || !w.tabs || email !== OWNER) throw new Error("API call to sheets failed with error: Requested entity was not found. SYNTHETIC"); w.google += 1; };
  const texts = row => { const out = row.map(c => c ?? ""); while (out.length && out.at(-1) === "") out.pop(); return out; };
  function change(tabs, request) {
    const [[kind, r]] = Object.entries(request), tab = tabs[r.sheetId ?? r.range.sheetId], used = () => tab.rows.findLastIndex(x => texts(x).length) + 1;
    const written = row => row.values.map(c => {
      const v = c.userEnteredValue?.stringValue;
      if (v !== undefined && (typeof v !== "string" || v.length > 50000 || !v.isWellFormed())) throw new Error("Invalid cell");
      return v ?? null;
    });
    if (kind === "updateCells") {
      const { startRowIndex: a, endRowIndex: b, endColumnIndex: end } = r.range;
      if (b - a !== r.rows.length || end > tab.columns || r.rows.some(x => x.values.length > end)) throw new Error("Invalid range");
      r.rows.forEach((x, i) => { tab.rows[a + i] = written(x); });
    } else if (kind === "appendCells") {
      const at = used();
      r.rows.forEach((x, i) => { if (x.values.length > tab.columns) throw new Error("Invalid columns"); tab.rows[at + i] = written(x); });
    } else if (kind === "appendDimension") tab.rows.push(...Array.from({ length: r.length }, () => []));
    else if (kind === "deleteDimension") {
      const { startIndex: a, endIndex: b } = r.range;
      if (b > tab.rows.length) throw new Error("Invalid row");
      if (tab.rows.length - 1 - (b - a) < 1) throw new Error("You can't delete all the rows that aren't frozen.");
      tab.rows.splice(a, b - a);
    } else throw new Error(`unknown ${kind}`);
  }
  /** One run of the script, as Google would start it. visitor: who has the page open; it runs as the owner whoever that is. */
  w.as = (visitor, runner = OWNER) => {
    const context = { console: { log() {} }, JSON,
      PropertiesService: { getScriptProperties: () => ({ getProperty: k => w.props[k] ?? null, setProperty: (k, v) => { w.props[k] = v; } }) },
      LockService: { getScriptLock: () => ({ tryLock: () => !w.locked, releaseLock() {} }) },
      Session: { getActiveUser: () => ({ getEmail: () => visitor }), getEffectiveUser: () => ({ getEmail: () => runner }) },
      Utilities: { DigestAlgorithm: { SHA_256: "sha256" }, Charset: { UTF_8: "utf8" }, getUuid: () => crypto.randomUUID(), base64Encode: b => Buffer.from(b).toString("base64"),
        computeDigest: (a, text) => [...new Int8Array(crypto.createHash(a).update(text).digest())] },
      HtmlService: { createHtmlOutput: html => { const o = { html, setTitle: () => o, addMetaTag: () => o }; return o; } },
      Sheets: { Spreadsheets: {
        create: body => { if (w.refuse) throw new Error("no"); w.tabs = body.sheets.map(s => ({ title: s.properties.title, columns: s.properties.gridProperties.columnCount, rows: Array.from({ length: w.rows ?? s.properties.gridProperties.rowCount }, () => []) })); w.created = (w.created ?? 0) + 1; return { spreadsheetId: "SYNTHETIC" }; },
        batchUpdate: ({ requests }, id) => {
          book(id, runner);
          if (w.before) { const f = w.before; w.before = null; f(); }
          const copy = structuredClone(w.tabs);
          for (const r of requests) change(copy, structuredClone(r));
          w.tabs = copy;
          if (w.lose) { w.lose = false; throw new Error("Empty response"); }
        },
        Values: {
          batchUpdate: ({ data }, id) => { book(id, runner); for (const d of data) w.tabs.find(t => d.range.startsWith(`'${t.title}'`)).rows[0] = [...d.values[0]]; },
          batchGet: (id, { ranges }) => { book(id, runner); return { valueRanges: ranges.map(range => {
            const [, title, a, to, b] = /^'([^']+)'!A(\d+):([A-Z]+)(\d*)$/.exec(range), rows = w.tabs.find(t => t.title === title).rows.slice(a - 1, b ? Number(b) : undefined).map(r => texts(r.slice(0, column(to))));
            while (rows.length && !rows.at(-1).length) rows.pop();
            return rows.length ? { range, values: rows } : { range };
          }) }; },
        },
      } } };
    vm.createContext(context);
    vm.runInContext(source, context);
    return context;
  };
  /** As google.script.run hands it on: only words, and only the functions a page may call. */
  w.run = (visitor, name, args) => {
    if (name.endsWith("_")) throw new Error("not callable");
    w.calls.push(name);
    const out = w.as(visitor)[name](...structuredClone(args));
    if (typeof out !== "string") throw new Error("not words");
    return out;
  };
  w.call = visitor => async (name, ...args) => {
    await null;
    const got = JSON.parse(w.run(visitor, name, args));
    if (got.error) throw Object.assign(new Error(got.error), { code: got.error });
    return got;
  };
  w.text = () => JSON.stringify(w.tabs);
  w.keys = n => w.tabs[n].rows.slice(1).filter(r => r.length).map(r => r[0]);
  return w;
}
module.exports = { world, build, OWNER, OTHER };
