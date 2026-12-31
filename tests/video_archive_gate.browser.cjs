// The archive's own screen behind a stand-in for a host that asks for a login before every file, as Vercel Authentication
// with "All Deployments" does (#381). Nothing here talks to Vercel. Run by tests/test_video_archive.py where Playwright is installed.
const assert = require("node:assert/strict");
const fs = require("node:fs"), http = require("node:http"), os = require("node:os"), path = require("node:path");
const { spawn } = require("node:child_process");
const { chromium } = require("playwright");

const folder = fs.mkdtempSync(path.join(os.tmpdir(), "video-archive-gate-"));
// GATE_APP: another server to put behind it, which then gets the cookie too (tests/video_cloud_host.py).
const COOKIE = process.env.GATE_COOKIE ?? "gate=synthetic-owner", SECRET = "합성비밀제목";
const gate = { how: 401, plain: false, refused: [] };
let app, host, login;

const listen = handler => new Promise(done => { const s = http.createServer(handler); s.listen(0, "127.0.0.1", () => done(s)); });

async function main() {
  app = spawn("python3", process.env.GATE_APP ? [process.env.GATE_APP] : ["prototypes/video-knowledge-archive/serve.py", "--port", "0", "--store", path.join(folder, "a.db"), "--provider", "mock"]);
  const inner = new URL(await new Promise((done, fail) => { app.stdout.once("data", d => done(String(d).trim())); app.once("exit", () => fail(new Error("server did not start"))); }));
  login = await listen((_, reply) => reply.writeHead(200, { "Content-Type": "text/html" }).end("<title>LOGIN</title>login page"));
  const door = `http://localhost:${login.address().port}/`; // Another origin, as the host's own login is.
  host = await listen((ask, reply) => {
    if (!(ask.headers.cookie ?? "").split("; ").includes(COOKIE)) {
      gate.refused.push(ask.url);
      // People are sent to the login; for files and requests the host may do the same or answer 401. Both are tried.
      return ask.headers["sec-fetch-mode"] === "navigate" || gate.how === 302 ? reply.writeHead(302, { Location: door }).end()
        : reply.writeHead(401, { "Content-Type": "text/html" }).end("login page");
    }
    const headers = { ...ask.headers, host: inner.host, ...ask.headers.origin ? { origin: inner.origin } : {} };
    const on = http.request({ host: inner.hostname, port: inner.port, path: ask.url, method: ask.method, headers }, got => {
      if (!gate.plain || ask.url !== "/") { reply.writeHead(got.statusCode, got.headers); return got.pipe(reply); }
      let page = "";
      got.setEncoding("utf8").on("data", d => { page += d; }).on("end", () => {
        const { "content-length": _, ...rest } = got.headers;
        reply.writeHead(got.statusCode, rest).end(page.replace(' crossorigin="use-credentials"', ""));
      });
    });
    on.on("error", () => reply.destroy());
    ask.pipe(on);
  });
  const url = `http://127.0.0.1:${host.address().port}/`, [name, value] = COOKIE.split("=");

  const browser = await chromium.launch();
  try {
    // Without the login not one file comes out, nor a record, nor a way to write one.
    for (const file of ["", "app.js", "api.js", "sw.js", "manifest.webmanifest", "icons/bch-1-192.png", "api/videos", "api/export"])
      assert.equal((await fetch(url + file, { redirect: "manual" })).status, 401, file);
    assert.equal((await fetch(`${url}api/videos`, { method: "POST", headers: { "X-Archive": "1" }, body: "{}" })).status, 401);

    const context = await browser.newContext({ locale: "ko-KR" }), page = await context.newPage();
    page.setDefaultTimeout(8000);
    const enter = () => context.addCookies([{ name, value, url }]), manifest = async () => {
      const cdp = await context.newCDPSession(page), got = await cdp.send("Page.getAppManifest"), { installabilityErrors } = await cdp.send("Page.getInstallabilityErrors");
      await cdp.detach();
      return { id: got.manifest?.id, errors: got.errors.length, not: installabilityErrors.map(e => e.errorId).filter(e => e !== "in-incognito") };
    };
    await page.goto(url);
    assert.equal(await page.title(), "LOGIN");

    // Logged in: an app of its own, since the page asks for its manifest with the login. Without those words the manifest is
    // refused, and Chromium still reports no installability error, so an empty list alone proves nothing: the id does.
    await enter();
    gate.plain = true;
    await page.goto(url);
    gate.refused.length = 0;
    const without = await manifest();
    assert.notEqual(without.id, `${url}video-archive`);
    assert.ok(gate.refused.includes("/manifest.webmanifest"));
    gate.plain = false;
    await page.reload();
    gate.refused.length = 0;
    assert.deepEqual(await manifest(), { id: `${url}video-archive`, errors: 0, not: [] });
    assert.deepEqual(gate.refused, []);
    await page.evaluate(() => navigator.serviceWorker.ready);
    const added = await page.evaluate(title => fetch("api/videos", { method: "POST", headers: { "X-Archive": "1" },
      body: JSON.stringify({ url: "https://www.youtube.com/watch?v=SYNTH-gate1", title }) }).then(r => r.ok), SECRET);
    assert.ok(added);
    await page.reload(); // Now through the service worker.
    await page.waitForFunction(word => document.body.textContent.includes(word), SECRET);
    const kept = () => page.evaluate(async () => {
      const all = {};
      for (const c of await caches.keys()) for (const r of await (await caches.open(c)).keys()) all[r.url] = await (await caches.match(r)).text();
      return all;
    });
    const before = await kept();
    assert.ok(Object.keys(before).length >= 8 && !JSON.stringify(before).includes(SECRET));

    // The login runs out while the app is open. The empty screen may stay; the login page never takes its place, and no record is served.
    for (const how of [401, 302]) {
      gate.how = how;
      await context.clearCookies();
      const seen = await page.evaluate(async () => {
        const shell = await fetch("app.js").then(r => r.status, () => "failed");
        const records = await fetch("api/videos", { headers: { "X-Archive": "1" } }).then(r => r.status, () => "failed");
        return { shell, records };
      });
      assert.notEqual(seen.records, 200);
      assert.deepEqual(await kept(), before, String(how));
      await page.goto(url);
      assert.equal(await page.title(), "LOGIN", "opening the app leads to the login, not to a dead screen");
      await enter();
      await page.goto(url);
      await page.waitForFunction(word => document.body.textContent.includes(word), SECRET);
      // What the person reads when it runs out in the middle of something.
      await context.clearCookies();
      await page.click('#tabs >> text="등록"');
      await page.click('#tabs >> text="홈"');
      await page.waitForFunction(() => document.getElementById("view").textContent.includes("하지 못했습니다"));
      assert.ok(!(await page.textContent("body")).includes(SECRET));
      await enter();
      await page.goto(url);
    }
  } finally { await browser.close(); }
}

main().then(() => 0, error => { console.error(error); return 1; }).then(code => {
  app?.kill();
  for (const s of [host, login]) { s?.closeAllConnections(); s?.close(); }
  fs.rmSync(folder, { recursive: true, force: true });
  process.exit(code);
});
