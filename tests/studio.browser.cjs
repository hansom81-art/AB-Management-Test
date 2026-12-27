// DESIGN STUDIO (#250) in a real browser: say it, see it, undo it, keep it, approve it. Run by tests/test_design_studio.py.
// Prints the address of the approval as JSON, so that the Python test can take it like a session does.
// SHOTS=<directory> also saves screenshots.
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { chromium } = require("playwright");

const ROOT = path.join(__dirname, ".."), APP = path.join(ROOT, "docs/dashboard"), shots = process.env.SHOTS;
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".webmanifest": "application/manifest+json" };
const real = JSON.parse(fs.readFileSync(path.join(ROOT, "design/approved.json"), "utf8")), book = JSON.parse(fs.readFileSync(path.join(ROOT, "design/regions.json"), "utf8"));
// The newest originals whose parts are registered, as if they were current. A newer logo may have none yet (#244).
const newest = i => Math.max(...real.filter(o => book[o.id] && o.project === i.project && o.asset === i.asset).map(o => o.version));
const items = real.filter(i => book[i.id] && i.version === newest(i)).map(i => ({ ...i, state: "approved" }));
const logo = project => items.find(i => i.state === "approved" && i.project === project && i.asset === "logo");
const nexus = logo("nexus"), ab = logo("ab-workspace");
const SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect id="ground" width="100" height="100" fill="#ffffff"/>
<g id="gem"><path d="M50 10L80 50L50 90L20 50Z" fill="#0066cc"/></g><path id="line" d="M10 95H90" stroke="#111111" stroke-width="2" fill="none"/></svg>`;

async function main() {
  const server = http.createServer((request, reply) => {
    const file = path.join(APP, request.url.split("?")[0].slice(1) || "index.html");
    if (!fs.existsSync(file)) return reply.writeHead(404).end();
    return reply.writeHead(200, { "content-type": TYPES[path.extname(file)] }).end(fs.readFileSync(file));
  });
  await new Promise(done => server.listen(0, done));
  const url = `http://localhost:${server.address().port}/`, browser = await chromium.launch({ env: { ...process.env, LC_ALL: "C.UTF-8" } }); // a Korean file name needs it
  let approval = null;
  try {
    // Each in its own context, all at once.
    await Promise.all([["folded", 344, 882], ["unfolded", 690, 829], ["pc", 1280, 800], ["dark", 344, 882, "dark"], ["swapped", 344, 882, "swapped"], ["offline", 344, 882, "offline"]].map(async ([name, width, height, how]) => {
      const context = await browser.newContext({ viewport: { width, height }, locale: "ko-KR", serviceWorkers: "block", hasTouch: width < 900, acceptDownloads: true, deviceScaleFactor: shots ? 2 : 1 });
      const page = await context.newPage(), problems = [], asked = [];
      page.setDefaultTimeout(20000);
      page.on("pageerror", e => problems.push(e.message));
      page.on("console", m => { if (m.type() === "error" && !/Failed to load/.test(m.text())) problems.push(m.text()); });
      page.on("request", r => { if (!r.url().startsWith(url) && !r.url().startsWith("blob:")) asked.push(new URL(r.url()).host); });
      await context.route("https://raw.githubusercontent.com/**", route => {
        const file = new URL(route.request().url()).pathname.split("/main/")[1];
        if (how === "offline") return route.abort("connectionfailed");
        if (file === "design/approved.json") return route.fulfill({ headers: { "access-control-allow-origin": "*" }, json: items });
        const from = how === "swapped" && /\.png$/.test(file) ? ab.file : file;
        return route.fulfill({ headers: { "access-control-allow-origin": "*" }, body: fs.readFileSync(path.join(ROOT, from)) });
      });
      await context.route("https://github.com/**", route => route.fulfill({ body: "opened" }));
      // Stands in for the phone's speech service: it says what the test wants, or fails.
      await context.addInitScript(() => {
        window.SpeechRecognition = window.webkitSpeechRecognition = class {
          start() {
            window.heard = (window.heard ?? 0) + 1;
            const { text, error } = window.nextSpeech ?? {};
            setTimeout(() => {
              if (error) this.onerror({ error });
              else for (const isFinal of [false, true]) this.onresult({ results: [Object.assign([{ transcript: isFinal ? text : text.slice(0, 3) }], { isFinal })] });
              this.onend();
            }, 20);
          }
          stop() {}
        };
      });
      if (how === "dark") await context.addInitScript(() => localStorage.setItem("nexus-theme", "dark"));
      await page.goto(`${url}studio.html#${nexus.id}`);
      if (how === "swapped" || how === "offline") {
        await page.waitForSelector("#state.failed");
        assert.match(await page.textContent("#state"), how === "swapped" ? /원본과 다릅니다/ : /읽지 못했습니다/);
        assert.ok(await page.isHidden("#work"));
        await context.close();
        return;
      }
      const said = text => page.waitForFunction(t => new RegExp(t).test(document.getElementById("said").textContent), text).catch(async () => assert.fail(`${name}: "${text}" was not said, but "${await page.textContent("#said")}"`));
      const type = async text => { await page.fill("#words", text); await page.click("#go"); };
      const pixels = () => page.evaluate(async () => { const c = document.querySelector("#after canvas"); return [...new Uint8Array(await crypto.subtle.digest("SHA-256", c.getContext("2d").getImageData(0, 0, c.width, c.height).data))].join(); });
      await page.waitForSelector("#work:not([hidden])");
      assert.match(await page.textContent("#state"), /방금 원본과 대조함/);
      assert.ok(await page.isDisabled("#approve") && await page.isDisabled("#undo"));
      const first = await pixels();

      // Voice: nothing is recorded before the user agreed, and then the sentence is applied at once.
      await page.evaluate(() => { window.nextSpeech = { text: "가운데 수정만 붉게" }; });
      await page.click("#mic");
      assert.ok(await page.isVisible("#consent"));
      assert.equal(await page.evaluate(() => window.heard ?? 0), 0);
      await page.click("#consent-yes");
      await said("적용했습니다. 수정: 색 빨강");
      assert.equal(await page.inputValue("#words"), "가운데 수정만 붉게");
      assert.match(await page.textContent("#proof"), /지정하지 않은 부분에서 바뀐 픽셀 0개/);
      const red = await pixels();
      assert.notEqual(red, first);
      if (shots) await page.screenshot({ path: `${shots}/${name}-voice.png`, fullPage: true });
      await page.evaluate(() => { window.nextSpeech = { error: "not-allowed" }; });
      await page.click("#mic");
      await said("마이크를 쓸 수 없습니다");

      // Typed, relative to what is there; unclear or impossible wishes leave the picture alone.
      await type("글자를 십 픽셀 아래로 내리고 10퍼센트 작게");
      await said("적용했습니다. 글자: 크기 90%, 아래로 10px|적용했습니다. 글자: 아래로 10px, 크기 90%");
      const both = await pixels();
      for (const [text, answer] of [["날개를 붉게", "어디인지 모르겠습니다"], ["글자를 300픽셀 위로", "겹칩니다"], ["수정을 10픽셀 위로", "지어내야"]]) {
        await type(text);
        await said(answer);
        assert.equal(await pixels(), both, text);
      }
      await type("되돌려줘");
      await said("한 단계 되돌렸습니다");
      assert.equal(await pixels(), red);
      await page.click("#undo");
      await page.waitForFunction(() => document.getElementById("undo").disabled);
      assert.equal(await pixels(), first, "undone completely");
      await page.click("#redo"); await page.waitForFunction(() => !document.getElementById("undo").disabled);
      await page.click("#redo"); await page.waitForFunction(() => document.getElementById("redo").disabled);
      assert.equal(await pixels(), both);

      // By finger: the smallest part under it, then the numbers. Quick taps all count.
      await page.click("#view-after");
      const frame = await page.locator("#after canvas").boundingBox();
      await page.locator("#after canvas").click({ position: { x: frame.width * .5, y: frame.height * .76 } });
      assert.equal(await page.textContent('#parts [aria-pressed="true"]'), "글자");
      await page.locator('[aria-label="굵기 늘리기"]').evaluate(b => { b.click(); b.click(); b.click(); });
      await page.waitForFunction(() => document.getElementById("set-thick")?.value === "1.5");
      await page.fill("#set-dy", "14"); await page.press("#set-dy", "Enter");
      await page.waitForFunction(() => /아래로 14px/.test(document.getElementById("summary").textContent));
      await page.fill("#set-scale", "5"); await page.press("#set-scale", "Enter");
      await said("20부터 300까지");
      assert.equal(await page.inputValue("#set-scale"), "90");
      const last = await pixels();

      // Versions, and the same place after the app was closed.
      await type("버전 저장");
      await said("이 기기에 저장했습니다");
      await page.click("#reset"); await said("원본으로 되돌렸습니다");
      assert.equal(await pixels(), first);
      await page.click("#versions button:has-text('불러오기')"); await said("불러왔습니다");
      assert.equal(await pixels(), last);
      await page.reload(); await page.waitForSelector("#work:not([hidden])"); await said("지난번에 고치던 곳");
      assert.equal(await pixels(), last);
      assert.ok(!/data:|base64/.test(await page.evaluate(() => localStorage.getItem("nexus-studio"))), "numbers only");

      await type("원본과 비교해 줘");
      assert.ok(await page.isVisible("#before canvas") && await page.isVisible("#after canvas"));
      for (const size of ["", "200%"]) {
        await page.evaluate(s => { document.documentElement.style.fontSize = s; }, size);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth) <= 0, `${name} ${size}: too wide`);
      }
      await page.evaluate(() => { document.documentElement.style.fontSize = ""; });
      const small = await page.$$eval("button, a, summary, select, input", all => all.filter(b => b.offsetParent && (b.getBoundingClientRect().height < 43.5 || b.getBoundingClientRect().width < 43.5)).map(b => b.id || b.textContent));
      assert.deepEqual(small, [], name);
      if (shots) await page.screenshot({ path: `${shots}/${name}-studio.png`, fullPage: true });

      // The saved file has the hash that the approval names, and the approval changes nothing by itself.
      const [saved] = await Promise.all([page.waitForEvent("download"), page.click("#download")]);
      const sha = crypto.createHash("sha256").update(fs.readFileSync(await saved.path())).digest("hex");
      assert.match(saved.suggestedFilename(), /^시안-승인전-.*\.png$/);
      await type("승인"); // the voice only opens the question
      await page.waitForSelector("#confirm[open]");
      const link = new URL(await page.getAttribute("#confirm-yes", "href"));
      assert.equal(link.origin + link.pathname, "https://github.com/hansom81-art/AB-Management-Test/issues/new");
      assert.ok(link.searchParams.get("body").includes(sha));
      assert.ok(link.href.length < 8000, String(link.href.length));
      if (shots) await page.screenshot({ path: `${shots}/${name}-approve.png` });
      await page.click("#confirm-no");
      if (name === "folded") approval = { title: link.searchParams.get("title"), body: link.searchParams.get("body"), sha };

      if (name === "folded") {
        // A file of one's own: never called approved, and nothing to deploy. The same bytes as an original are recognised.
        await page.click("#source summary");
        await page.setInputFiles("#file", { name: "x.svg", mimeType: "image/svg+xml", buffer: Buffer.from(SVG) });
        await page.waitForFunction(() => /등록되지 않은/.test(document.getElementById("state").textContent));
        await type("gem 붉게"); await said("적용했습니다. gem: 색 빨강");
        await type("line 굵기 2픽셀 굵게"); await said("line: 굵기");
        await type("gem 10퍼센트 작게"); await said("크기 90%");
        assert.ok(await page.isDisabled("#approve"));
        const [drawing] = await Promise.all([page.waitForEvent("download"), page.click("#download")]);
        const text = fs.readFileSync(await drawing.path(), "utf8");
        assert.match(text, /id="gem" transform="translate\(50 50\) scale\(0\.9\) translate\(-50 -50\)"><path[^>]*fill="#c81e1e"/);
        assert.match(text, /id="line"[^>]*stroke-width="4"/);
        assert.match(text, /id="ground"[^>]*fill="#ffffff"/);
        for (const [bad, why] of [[SVG.replace("<g", "<script>1</script><g"), "프로그램"], ["<svg", "손상"], [SVG.replace(/ id="\w+"/g, ""), "레이어가 없습니다"]]) {
          await page.setInputFiles("#file", { name: "x.svg", mimeType: "image/svg+xml", buffer: Buffer.from(bad) });
          await page.waitForFunction(t => document.getElementById("state").textContent.includes(t), why);
          assert.ok(await page.isHidden("#work"));
        }
        await page.setInputFiles("#file", path.join(ROOT, ab.file));
        await page.waitForFunction(id => document.getElementById("state").textContent.includes(`같은 파일입니다: ${id}`), ab.id);
        await type("하늘색 막대를 빨간색으로"); await said("평행사변형: 색 빨강");
      }
      assert.deepEqual(problems, [], name);
      assert.deepEqual([...new Set(asked)], ["raw.githubusercontent.com"], "nothing else is contacted");
      await context.close();
    }));
  } finally { await browser.close(); server.close(); }
  console.log(JSON.stringify(approval));
}
main().catch(error => { console.error(error); process.exit(1); });
