// An installed AB WORKSPACE brings itself up to date (#377), in a real Chromium with its service worker. Made-up addresses only.
// OLD=<directory> plays a real earlier docs folder as the installed version instead of the one made here.
const assert = require("node:assert/strict"), fs = require("node:fs"), http = require("node:http"), path = require("node:path"), { chromium } = require("playwright");
const DOCS = path.join(__dirname, "..", "docs"), BASE = "/AB-Management-Test/", CARD = ".cards a:has-text('경영지원 업무현황')";
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".webmanifest": "application/manifest+json" };
const BOARD = "https://claude.ai/artifact/SYNTHETICsynthetic1234", APP = "https://script.google.com/macros/s/SYNTHETIC/exec", LINKS = JSON.stringify({ requests: { ledger: `${APP}?v=ledger`, dashboard: BOARD } });
const NOW = fs.readFileSync(path.join(DOCS, "workspace/index.html"), "utf8").match(/data-version="([^"]+)"/)[1], PAST = "20261230-0a0a0a0a", NEXT = "20270101-bbbbbbbb", LAST = "20270102-cccccccc";

const stamp = to => (name, body) => body.replaceAll(NOW, to);
/** The version before #377: no update.js, a worker that never takes over by itself, and a card that leads to Google's ledger. */
const past = (name, body) => {
  body = body.replaceAll(NOW, PAST);
  if (name.endsWith("workspace/index.html")) return body.replace('<script src="update.js" defer></script>\n', "");
  if (name.endsWith("workspace/app.js")) return `${body.replaceAll("boardApp()", "null")}\nnavigator.serviceWorker?.register("sw.js");`;
  if (name.endsWith("workspace/sw.js")) return body.replace('"update.js", ', "").replace(/ {2}const before = [\s\S]*?skipWaiting\(\);\n/, "").replace(/self\.addEventListener\("message"[\s\S]*?\n}\);\n/, "");
  return body;
};
/** A site of its own for each check, so that they can run side by side. */
async function site() {
  let deployed = stamp(NOW), root = DOCS;
  const server = http.createServer((request, reply) => {
    let name = decodeURIComponent(request.url.split("?")[0]);
    if (name.endsWith("/")) name += "index.html";
    const file = path.join(root, name.slice(BASE.length));
    if (!name.startsWith(BASE) || !file.startsWith(root) || !fs.existsSync(file)) return reply.writeHead(404).end();
    const body = /\.(html|js)$/.test(name) ? deployed(name, fs.readFileSync(file, "utf8")) : fs.readFileSync(file);
    if (body === null) return reply.writeHead(404).end(); // not deployed yet
    reply.writeHead(200, { "Content-Type": TYPES[path.extname(file)] ?? "text/plain", "Cache-Control": "max-age=600" }); // as GitHub Pages
    reply.end(body);
  });
  await new Promise(done => server.listen(0, "127.0.0.1", done));
  const put = change => { root = DOCS; deployed = change; };
  return { url: `http://localhost:${server.address().port}${BASE}workspace/`, put, old: () => { put(past); if (process.env.OLD) { root = process.env.OLD; deployed = (_, body) => body; } } };
}
const until = async (check, what) => { for (let i = 0; i < 100; i++) { if (await check().catch(() => false)) return; await new Promise(r => setTimeout(r, 100)); } throw new Error(`not in time: ${what}`); };
const quiet = () => new Promise(r => setTimeout(r, 700)); // long enough for a wrong reload to happen
const version = page => page.getAttribute("html", "data-version");
const caches_ = page => page.evaluate(async () => (await caches.keys()).filter(n => n.startsWith("ab-workspace-")).sort());
const state = page => page.evaluate(async () => { const r = await navigator.serviceWorker.getRegistration(); return { waiting: Boolean(r.waiting), installing: Boolean(r.installing) }; });
const come = page => page.evaluate(() => { document.dispatchEvent(new Event("visibilitychange")); }); // the person comes back to the app

async function main() {
  const browser = await chromium.launch();
  const device = async (width = 390, height = 844) => {
    const context = await browser.newContext({ viewport: { width, height }, locale: "ko-KR" });
    await context.route("https://**", route => route.fulfill({ contentType: "text/html", body: "<title>played</title><link rel=icon href=data:,>" }));
    context.on("page", page => { page.loads = 0; page.wrong = []; page.on("domcontentloaded", () => { page.loads++; }); page.on("pageerror", e => page.wrong.push(e.message)); });
    context.setDefaultTimeout(10000);
    return context;
  };
  const start = async (context, url) => { const page = await context.newPage(); await page.goto(url); await page.waitForSelector(CARD); await page.evaluate(() => navigator.serviceWorker.ready); return page; };
  /** Visited once and opened again, so that its worker serves it. */
  const installed = async (context, url) => {
    const page = await start(context, url);
    await page.evaluate(([l, a]) => { localStorage.setItem("ab-workspace.links", l); return self.requestDoor.set(a); }, [LINKS, APP]);
    await quiet();
    assert.equal(page.loads, 1, "the first visit does not load twice");
    await page.close();
    return start(context, url);
  };
  /** A place to type: a device that knows no ledger asks for its address. */
  const connecting = page => page.evaluate(async () => { localStorage.removeItem("ab-workspace.links"); await self.requestDoor.set(""); location.hash = "ledger"; }).then(() => page.click(".connect summary"));
  const fine = page => assert.deepEqual(page.wrong, []);

  // From the version before this one, on a phone, a folded and an open foldable. The first opening downloads and touches nothing; the next one is new.
  const replaced = async (width, height) => {
    const { url, put, old } = await site(); old();
    const context = await device(width, height);
    let page = await installed(context, url);
    const first = await version(page);
    assert.notEqual(first, NOW);
    assert.equal(await page.getAttribute(CARD, "href"), "#ledger");
    await page.close();
    put(stamp(NOW));
    page = await start(context, url);
    assert.equal(await version(page), first, "the old version is what opens");
    await page.evaluate(() => { self.mine = "typed"; });
    await until(async () => (await caches_(page)).join() === `ab-workspace-${NOW}`, "the first replacement");
    await quiet();
    assert.deepEqual([await version(page), await page.evaluate(() => self.mine), page.loads], [first, "typed", 1], "the open screen stays whole");
    await page.close();
    page = await start(context, url);
    assert.equal(await version(page), NOW);
    await quiet();
    assert.equal(page.loads, 1);
    await page.click(CARD); // the address registered long ago, one press
    await page.waitForSelector(".whole .waiting");
    assert.equal(await page.getAttribute(".whole iframe", "src"), `${APP}?v=ledger`); // and not Claude's, which is registered too (#394)
    assert.equal(context.pages().length, 1);
    await page.goBack();
    await page.waitForSelector(CARD);
    assert.deepEqual(await page.evaluate(async () => [localStorage.getItem("ab-workspace.links"), await self.requestDoor.get()]), [LINKS, APP]);
    await context.setOffline(true);
    await page.reload();
    await page.waitForSelector(CARD);
    assert.equal(await version(page), NOW);
    await page.click(CARD);
    await page.waitForSelector(".whole [role=status]:has-text('인터넷에 연결되어 있지 않아')");
    fine(page);
    await context.close();
  };
  // Two windows of the old version: neither loses its files. The new one starts after both are closed.
  const pair = async () => {
    const { url, put, old } = await site(); old();
    const context = await device(), one = await installed(context, url), two = await start(context, url), before = await caches_(one);
    put(stamp(NOW));
    await one.reload();
    await until(async () => (await state(one)).waiting, "waiting");
    assert.deepEqual(await caches_(one), [...before, `ab-workspace-${NOW}`].sort());
    await one.close(); await two.close();
    let page;
    await until(async () => { page = await start(context, url); const v = await version(page); if (v !== NOW) await page.close(); return v === NOW; }, "after both are closed");
    await context.close();
  };
  // From here on by itself: opened, and come back to.
  const itself = async () => {
    const { url, put } = await site();
    const context = await device();
    let page = await installed(context, url);
    await page.close();
    put(stamp(NEXT));
    page = await start(context, url);
    await until(async () => await version(page) === NEXT, "while it is open");
    await quiet();
    assert.equal(page.loads, 2, "one reload, no more");
    put(stamp(LAST));
    await come(page);
    await until(async () => await version(page) === LAST, "on the way back to the app");
    await quiet();
    assert.equal(page.loads, 3);
    assert.deepEqual(await caches_(page), [`ab-workspace-${LAST}`]);
    assert.equal(await page.evaluate(() => localStorage.getItem("ab-workspace.links")), LINKS);
    // A half-finished deployment (the page and the worker differ) and no connection change nothing.
    put((name, body) => name.endsWith("sw.js") ? body.replaceAll(NOW, NEXT) : body);
    await come(page);
    await quiet();
    await context.setOffline(true);
    await come(page);
    await quiet();
    await until(async () => (await caches_(page)).join() === `ab-workspace-${LAST}`, "nothing left of the half-finished one");
    assert.deepEqual([await version(page), page.loads], [LAST, 3]);
    fine(page);
    await context.close();
  };
  // Words typed, the ledger in its frame, and an example that is only in memory are not taken away. The new version waits for the next screen.
  const held = [
    ["typing", async p => { await connecting(p); await p.fill(".connect textarea", "쓰던 글"); }, p => p.click(".tabs a[href='#home']")],
    ["frame", async p => { await p.evaluate(() => { location.hash = "ledger"; }); await p.waitForSelector("iframe", { state: "attached" }); }, p => p.goBack()],
    ["memory", async p => { await p.evaluate(() => { location.hash = "work"; }); await p.evaluate(() => document.documentElement.setAttribute("data-unsaved", "")); }, null],
  ].map(([name, enter, leave]) => async () => {
    const { url, put } = await site(), context = await device(), page = await installed(context, url);
    await enter(page);
    put(stamp(NEXT));
    await come(page);
    await until(async () => (await state(page)).waiting, `${name}: downloaded`);
    await quiet();
    assert.deepEqual([await version(page), page.loads], [NOW, 1], name);
    if (name === "typing") assert.equal(await page.inputValue(".connect textarea"), "쓰던 글");
    if (leave) await leave(page); else await page.reload();
    await until(async () => await version(page) === NEXT, `${name}: afterwards`);
    await quiet();
    assert.ok(page.loads <= 3, `${name}: ${page.loads}`);
    fine(page);
    await context.close();
  });
  // Two windows: the one with typed words keeps its screen while the other moves on, and follows afterwards.
  const both = async () => {
    const { url, put } = await site(), context = await device(), one = await installed(context, url), two = await start(context, url);
    await connecting(one);
    await one.fill(".connect textarea", "쓰던 글");
    put(stamp(NEXT));
    await come(two);
    await until(async () => await version(two) === NEXT, "the other window");
    await quiet();
    assert.deepEqual([await version(one), await one.inputValue(".connect textarea")], [NOW, "쓰던 글"]);
    await one.click(".tabs a[href='#home']");
    await until(async () => await version(one) === NEXT, "this window");
    await quiet();
    assert.deepEqual([one.loads, two.loads], [2, 2]);
    fine(one); fine(two);
    await context.close();
  };
  // #379: Chromium sometimes never makes the switch that a window asked for, and only loading again helps. This worker is deaf in the same way, to the first window or to all.
  const deaf = all => (name, body) => name.endsWith("workspace/sw.js") ? `let first;\nself.addEventListener("message", e => { if (e.data !== "apply") return; first ??= e.source.id; if (${all} || e.source.id === first) e.stopImmediatePropagation(); });\n${stamp(NEXT)(name, body)}` : stamp(NEXT)(name, body);
  const lost = async () => {
    const { url, put } = await site(), context = await device();
    let page = await installed(context, url);
    await page.close();
    put(deaf(false));
    page = await start(context, url);
    await until(async () => await version(page) === NEXT, "after a lost switch");
    await quiet();
    assert.equal(page.loads, 3, "once to try again, once for the new version");
    fine(page);
    await context.close();
  };
  // If it never works, the window loads again once and then leaves the person alone. Words typed in the meantime stay.
  const never = async typed => {
    const { url, put } = await site(), context = await device(), page = await installed(context, url);
    put(deaf(true));
    await come(page);
    await until(async () => (await state(page)).waiting, "waiting");
    if (typed) {
      await new Promise(r => setTimeout(r, 1000)); // asked, not yet given up
      await connecting(page);
      await page.fill(".connect textarea", "쓰던 글");
    }
    await new Promise(r => setTimeout(r, 5000));
    if (!typed) await page.evaluate(() => { location.hash = "work"; }); // another screen asks again
    await new Promise(r => setTimeout(r, 4000));
    assert.deepEqual([await version(page), page.loads], [NOW, typed ? 1 : 2]);
    if (typed) assert.equal(await page.inputValue(".connect textarea"), "쓰던 글");
    fine(page);
    await context.close();
  };
  // A download that breaks off leaves no cache behind, and the next check brings the version.
  const broken = async () => {
    const { url, put } = await site(), context = await device(), page = await installed(context, url);
    let asked = false;
    put((name, body) => { if (name.endsWith("workspace/work.js")) { asked = true; return null; } return stamp(NEXT)(name, body); });
    await come(page);
    await until(async () => asked, "the file that is missing");
    await until(async () => (await caches_(page)).join() === `ab-workspace-${NOW}` && !(await state(page)).installing, "nothing left behind");
    assert.equal(await version(page), NOW);
    put(stamp(NEXT));
    await come(page);
    await until(async () => await version(page) === NEXT, "the next check");
    fine(page);
    await context.close();
  };
  // Three at a time: a browser window with a worker takes most of a core.
  const checks = [() => replaced(390, 844), itself, pair, () => replaced(344, 882), both, () => replaced(884, 1104), ...held, lost, () => never(false), () => never(true), broken];
  await Promise.all([0, 1, 2].map(async () => { while (checks.length) await checks.shift()(); }));
  await browser.close();
}
main().then(() => console.log("update checks passed"), error => { console.error(error); process.exitCode = 1; }).finally(() => process.exit());
