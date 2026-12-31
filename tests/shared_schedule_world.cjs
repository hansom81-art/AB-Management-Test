// Runs a built Code.gs (the shared schedule, or the work records) against stand-ins for Google's services. Every account and schedule is made up.
const crypto = require("node:crypto"), vm = require("node:vm"), { execFileSync } = require("node:child_process");
const ROOT = require("node:path").join(__dirname, "..");
const build = (what, app = "shared-schedule") => execFileSync("python3", ["-c", `import sys; sys.path.insert(0, 'prototypes/${app}'); import build; sys.stdout.buffer.write(build.${what}().encode())`], { cwd: ROOT, maxBuffer: 1e8 }).toString();
const OWNER = "owner@example.com", MATE = "mate@example.com", OTHER = "other@example.com";

function world(app) {
  const w = { tabs: null, props: {}, shared: new Set([OWNER]), readers: new Set(), locked: false, before: null, after: null, requests: [], triggers: [],
    other: {} }; // other: more sheets by id, each { tabs, shared }
  const at = id => w.other[id] ?? w;
  const source = build("code", app), tab = range => /^'([^']+)'!/.exec(range)[1];
  const refuse = () => { throw new Error("API call to sheets.spreadsheets failed with error: The caller does not have permission"); };
  /** One run of the script, as Google would start it for this account. */
  w.as = email => {
    const store = { getProperty: k => w.props[k] ?? null, setProperty: (k, v) => { w.props[k] = v; } };
    const every = { timeBased: () => every, everyMinutes: n => { w.triggers.push(n); return every; }, create() {} };
    const context = { console, Date, JSON, ScriptApp: { newTrigger: () => every },
      PropertiesService: { getScriptProperties: () => store }, LockService: { getScriptLock: () => ({ tryLock: () => !w.locked, releaseLock() {} }) },
      Session: { getActiveUser: () => ({ getEmail: () => email }), getEffectiveUser: () => ({ getEmail: () => email }) },
      Utilities: { DigestAlgorithm: { SHA_256: "sha256" }, Charset: { UTF_8: "utf8" }, computeDigest: (a, text) => [...crypto.createHash(a).update(text).digest()], base64Encode: b => Buffer.from(b).toString("base64") },
      HtmlService: { createHtmlOutput: html => { const o = { html, setTitle: () => o, addMetaTag: () => o }; return o; } },
      Sheets: { Spreadsheets: {
        create: body => { w.tabs = Object.fromEntries(body.sheets.map(s => [s.properties.title, []])); return { spreadsheetId: "SYNTHETIC" }; },
        batchUpdate: ({ requests }, id) => { w.requests.push(...requests); for (const r of requests) if (r.addSheet) { const t = at(id).tabs, name = r.addSheet.properties.title; if (t[name]) throw new Error("already exists"); t[name] = []; } },
        Values: {
          batchUpdate: ({ data }) => { for (const d of data) w.tabs[tab(d.range)] = d.values.map(r => [...r]); },
          batchGet: (id, { ranges }) => { if (!at(id).shared.has(email) && !w.readers.has(email)) refuse(); return { valueRanges: ranges.map(r => ({ values: at(id).tabs[tab(r)].map(x => [...x]) })) }; },
          update: ({ values }, id, range, how) => {
            if (!at(id).shared.has(email)) refuse();
            if (how.valueInputOption !== "RAW") throw new Error("not RAW");
            if (!at(id).tabs[tab(range)]) throw new Error("Unable to parse range");
            at(id).tabs[tab(range)] = values.map(r => [...r]);
          },
          append: ({ values }, id, range, how) => {
            if (!at(id).shared.has(email)) refuse();
            if (how.valueInputOption !== "RAW") throw new Error("not RAW");
            if (w.before) { const f = w.before; w.before = null; f(); }
            at(id).tabs[tab(range)].push(...values.map(r => [...r]));
            if (w.after) { const f = w.after; w.after = null; f(); }
          },
        } } } };
    vm.createContext(context);
    vm.runInContext(source, context);
    return context;
  };
  w.read = (email, stamp = "") => JSON.parse(w.as(email).planRead(stamp));
  w.save = (email, op) => JSON.parse(w.as(email).planSave(JSON.stringify(op)));
  w.team = () => { w.as(OWNER).setup(); w.tabs["팀원"] = [w.tabs["팀원"][0], [OWNER, "팀원 A", "관리자"], [MATE, "팀원 B", "팀원"]]; w.shared.add(MATE); return w; };
  return w;
}
module.exports = { world, build, OWNER, MATE, OTHER };
