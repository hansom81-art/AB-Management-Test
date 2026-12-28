// Runs the built Code.gs against stand-ins for Google's services. The push body is opened with Node's own crypto.
const crypto = require("node:crypto"), zlib = require("node:zlib"), vm = require("node:vm"), { execFileSync } = require("node:child_process");
const ROOT = require("node:path").join(__dirname, "..");
const source = execFileSync("python3", ["-c", "import sys; sys.path.insert(0, 'prototypes/request-alert'); import build; sys.stdout.buffer.write(build.code().encode())"], { cwd: ROOT, maxBuffer: 1e8 }).toString();
const signed = b => [...b].map(x => (x << 24) >> 24), raw = list => Buffer.from(list.map(x => { if (x < -128 || x > 127) throw new Error("not a Java byte"); return x & 255; }));

function world(at) {
  const w = { now: Date.parse(at), values: [], tabs: [{ sheetId: 7, title: "요청'접수", gridProperties: {} }], props: {}, triggers: [], pushes: [], mails: [], code: 201, broken: null, locked: false };
  const ecdh = crypto.createECDH("prime256v1"), auth = crypto.randomBytes(16);
  ecdh.generateKeys();
  w.device = (name = "one", more = {}) => Buffer.from(JSON.stringify({ endpoint: `https://fcm.googleapis.com/fcm/send/${name}`, p256dh: ecdh.getPublicKey("base64url"), auth: auth.toString("base64url"), ...more })).toString("base64url");
  const blob = data => ({ getBytes: () => signed(data), getDataAsString: () => data.toString("utf8"), data });
  const store = {
    getProperty: k => w.props[k] ?? null, getProperties: () => ({ ...w.props }), deleteProperty: k => { delete w.props[k]; },
    setProperty(k, v) { if (Buffer.byteLength(v) > 9216) throw new Error("property too large"); w.props[k] = v; },
    setProperties(all) { for (const [k, v] of Object.entries(all)) store.setProperty(k, v); },
  };
  /** The first tab's rows are w.values; another tab brings its own `values`. */
  const read = range => {
    const tab = w.tabs.find(t => `'${t.title.replace(/'/g, "''")}'` === range);
    if (!tab) throw new Error("range " + range);
    const values = tab.sheetId === 7 ? w.values : tab.values ?? [];
    return values.length ? { values: values.map(r => [...r]) } : {};
  };
  class Clock extends Date { constructor(...a) { super(...(a.length ? a : [w.now])); } static now() { return w.now; } }
  const context = {
    Date: Clock, console,
    PropertiesService: { getScriptProperties: () => store },
    LockService: { getScriptLock: () => ({ tryLock: () => !w.locked, releaseLock() {} }) },
    Session: { getEffectiveUser: () => ({ getEmail: () => "owner@example.com" }) },
    MailApp: { sendEmail: (to, subject, body) => w.mails.push({ to, subject, body }) },
    ScriptApp: {
      getService: () => ({ getUrl: () => "https://script.google.com/macros/s/TEST_id-1/exec" }), getProjectTriggers: () => [...w.triggers],
      deleteTrigger: t => { w.triggers = w.triggers.filter(x => x !== t); },
      newTrigger: name => ({ timeBased: () => ({ everyMinutes: n => ({ create: () => w.triggers.push({ name, n, getHandlerFunction: () => name }) }) }) }),
    },
    Sheets: { Spreadsheets: {
      get: () => { if (w.broken) throw new Error(w.broken); return { sheets: w.tabs.map(properties => ({ properties })) }; },
      Values: { get: (id, range) => read(range), batchGet: (id, { ranges, ...how }) => { w.batches = (w.batches ?? 0) + 1; w.asked = how; return { valueRanges: ranges.map(read) }; } },
    } },
    Utilities: {
      DigestAlgorithm: { SHA_256: "sha256" }, getUuid: () => crypto.randomUUID(), sleep: ms => { w.now += ms; },
      computeDigest: (a, data) => signed(crypto.createHash(a).update(raw(data)).digest()),
      computeHmacSha256Signature: (data, key) => signed(crypto.createHmac("sha256", raw(key)).update(raw(data)).digest()),
      base64Encode: data => raw(data).toString("base64"), base64Decode: t => signed(Buffer.from(t, "base64")),
      base64EncodeWebSafe: data => raw(data).toString("base64").replace(/\+/g, "-").replace(/\//g, "_"),
      base64DecodeWebSafe: t => { if (t.length % 4) throw new Error("padding"); return signed(Buffer.from(t, "base64url")); },
      newBlob: data => blob(typeof data === "string" ? Buffer.from(data) : raw(data)),
      gzip: b => blob(zlib.gzipSync(b.data)), ungzip: b => blob(zlib.gunzipSync(b.data)),
    },
    UrlFetchApp: { fetch(url, o) {
      if (o.method !== "post") {
        if (w.news === "down") throw new Error("no network");
        w.reads = (w.reads ?? 0) + 1;
        return { getResponseCode: () => (w.news ? 200 : 404), getContentText: () => (typeof w.news === "string" ? w.news : JSON.stringify(w.news)) };
      }
      if (w.code === "down") throw new Error("no network");
      const body = raw(o.payload), salt = body.subarray(0, 16), theirs = body.subarray(21, 86), sealed = body.subarray(86);
      const mac = (key, ...parts) => crypto.createHmac("sha256", key).update(Buffer.concat(parts.map(p => Buffer.from(p)))).digest();
      const ikm = mac(mac(auth, ecdh.computeSecret(theirs)), "WebPush: info\0", ecdh.getPublicKey(), theirs, [1]), prk = mac(salt, ikm);
      const open = crypto.createDecipheriv("aes-128-gcm", mac(prk, "Content-Encoding: aes128gcm\0", [1]).subarray(0, 16), mac(prk, "Content-Encoding: nonce\0", [1]).subarray(0, 12));
      open.setAuthTag(sealed.subarray(-16));
      const plain = Buffer.concat([open.update(sealed.subarray(0, -16)), open.final()]);
      if (plain.at(-1) !== 2) throw new Error("padding");
      const [, token, key] = o.headers.Authorization.match(/^vapid t=(\S+), k=(\S+)$/), [head, claim, signature] = token.split("."), point = Buffer.from(key, "base64url");
      const jwk = { kty: "EC", crv: "P-256", x: point.subarray(1, 33).toString("base64url"), y: point.subarray(33).toString("base64url") };
      const valid = crypto.verify("sha256", Buffer.from(`${head}.${claim}`), { key: crypto.createPublicKey({ key: jwk, format: "jwk" }), dsaEncoding: "ieee-p1363" }, Buffer.from(signature, "base64url"));
      if (!valid) throw new Error("VAPID signature");
      const code = typeof w.code === "function" ? w.code(url) : w.code;
      w.pushes.push({ url, code, at: w.now, headers: o.headers, claim: JSON.parse(Buffer.from(claim, "base64url")), ...JSON.parse(plain.subarray(0, -1)) });
      return { getResponseCode: () => code };
    } },
    HtmlService: { XFrameOptionsMode: { ALLOWALL: "all" }, createHtmlOutput: html => ({ html, setTitle() { return this; }, addMetaTag() { return this; }, setXFrameOptionsMode(mode) { this.frames = mode; return this; } }) },
  };
  vm.createContext(context);
  vm.runInContext(source, context);
  w.run = (name, ...args) => { const out = vm.runInContext(name, context)(...JSON.parse(JSON.stringify(args))); return out === undefined ? null : JSON.parse(JSON.stringify(out)); };
  w.code_ = text => vm.runInContext(text, context);
  /** Passes the minutes one by one, as the trigger does. Returns the alerts sent meanwhile. */
  w.pass = minutes => { const from = w.pushes.length; for (let i = 0; i < minutes; i++) { w.now += 60000; if (w.triggers.some(t => t.name === "tick")) w.run("tick"); if (i % 5 === 4 && w.triggers.some(t => t.name === "news")) w.run("news"); } return w.pushes.slice(from); };
  return w;
}
module.exports = { world, ROOT };
