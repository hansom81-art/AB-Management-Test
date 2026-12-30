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
      page.setDefaultTimeout(12000);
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
      // Stands in for the phone's speech service. Like Chrome on Android it ends by itself after each pause, and repeats what it said a little
      // longer each time, marked as final. `sessions`: what is heard between two pauses. After the last one it listens until it is stopped.
      await context.addInitScript(() => {
        window.SpeechRecognition = window.webkitSpeechRecognition = class {
          start() {
            window.heard = (window.heard ?? 0) + 1;
            window.asked = { lang: this.lang, continuous: this.continuous, interim: this.interimResults };
            const { sessions = [], error, others = [], open } = window.nextSpeech ?? {}, text = sessions.shift();
            const say = (list, isFinal) => this.onresult?.({ results: list.map(t => Object.assign([t, ...others].map(transcript => ({ transcript, confidence: 0 })), { isFinal })) });
            if (error) return setTimeout(() => { this.onerror({ error }); this.onend?.(); }, 10);
            if (text === undefined) { this.waiting = true; return undefined; }
            return setTimeout(() => {
              say([text.slice(0, 3)], false);
              say([text.slice(0, 5), text], !open);
              if (sessions.length) this.onend?.(); else this.waiting = true;
            }, 10);
          }
          stop() { if (this.waiting) setTimeout(() => this.onend?.(), 10); }
          abort() {}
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
      const states = (test, arg) => page.waitForFunction(test, arg).catch(async () => assert.fail(`${name}: ${arg ?? test}: "${await page.textContent("#state")}"`));
      const said = text => page.waitForFunction(t => new RegExp(t).test(document.getElementById("said").textContent), text).catch(async () => assert.fail(`${name}: "${text}" was not said, but "${await page.textContent("#said")}"`));
      const type = async text => { await page.fill("#words", text); await page.click("#go"); };
      const pixels = () => page.evaluate(async () => { const c = document.querySelector("#after canvas"); return [...new Uint8Array(await crypto.subtle.digest("SHA-256", c.getContext("2d").getImageData(0, 0, c.width, c.height).data))].join(); });
      await page.waitForSelector("#work:not([hidden])");
      assert.match(await page.textContent("#state"), /방금 원본과 대조함/);
      assert.ok(await page.isDisabled("#approve") && await page.isDisabled("#undo"));
      const first = await pixels();
      const speak = async (speech, heard) => {
        await page.evaluate(s => { window.nextSpeech = s; }, speech);
        await page.click("#mic");
        await page.waitForFunction(t => document.getElementById("words").value === t, heard);
        await page.click("#mic");
      };
      // One card for each approved logo, from the same list as the DESIGN VAULT.
      assert.deepEqual(await page.$$eval("#originals button", all => all.map(b => [b.id, b.disabled])), items.filter(i => i.asset === "logo").map(i => [`card-${i.project}`, false]));
      await page.waitForFunction(() => [...document.querySelectorAll("#originals img")].filter(i => i.naturalWidth).length === 3);

      // Voice: nothing is recorded before the user agreed, and then the sentence is applied at once.
      await page.evaluate(() => { window.nextSpeech = { sessions: ["음 가운데 수정만", "붉게 해 줘"] }; });
      await page.click("#mic");
      assert.ok(await page.isVisible("#consent"));
      assert.equal(await page.evaluate(() => window.heard ?? 0), 0);
      await page.click("#consent-yes");
      // A pause in the middle ends nothing, and nothing is applied before the user says that it was all.
      await page.waitForFunction(() => document.getElementById("words").value === "음 가운데 수정만 붉게 해 줘");
      assert.equal(await pixels(), first);
      assert.deepEqual(await page.evaluate(() => window.asked), { lang: "ko-KR", continuous: true, interim: true });
      await page.click("#mic");
      await said("적용했습니다. 수정: 색 빨강");
      assert.match(await page.textContent("#proof"), /지정하지 않은 부분에서 바뀐 픽셀 0개/);
      const red = await pixels();
      assert.notEqual(red, first);
      if (shots) await page.screenshot({ path: `${shots}/${name}-voice.png`, fullPage: true });
      await page.evaluate(() => { window.nextSpeech = { error: "not-allowed" }; });
      await page.click("#mic");
      await said("마이크를 쓸 수 없습니다");
      // Not understood: what else it may have heard is offered, not chosen. Cut off before the end: only shown.
      await speak({ sessions: ["글짜럴 이리로"], others: ["띠를 파랗게"] }, "글짜럴 이리로");
      await page.waitForSelector("#maybe button");
      assert.equal(await pixels(), red);
      await page.click("#maybe button"); await said("띠: 색 파랑");
      await type("되돌려"); await said("한 단계 되돌렸습니다");
      await speak({ sessions: ["띠를 파랗"], open: true }, "띠를 파랗");
      await said("글을 확인하고");
      assert.equal(await pixels(), red);

      // A conversation: more of the same, a correction of the sentence before, and one change alone back to the original.
      await type("글자를 10픽셀 아래로"); await said("글자: 아래로 10px");
      const ten = await pixels();
      await type("조금 더"); await said("글자: 아래로 15px");
      await type("아니 3픽셀 위로"); await said("앞의 변경을 고쳤습니다. 글자: 아래로 7px");
      await type("글자 색을 네이비로 하고 나머지는 그대로 둬"); await said("색 네이비");
      await type("글자만 원래대로"); await said("원래대로: 글자 전체");
      assert.equal(await pixels(), red, "the red crystal stays");
      await type("글자를 10픽셀 아래로"); await said("글자: 아래로 10px");
      assert.equal(await pixels(), ten);
      await page.click("#talk button"); await said("글을 고치고 적용을 누르세요");
      assert.equal(await page.inputValue("#words"), "글자를 10픽셀 아래로");
      assert.equal(await pixels(), red);
      if (shots) await page.screenshot({ path: `${shots}/${name}-talk.png`, fullPage: true });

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
      await type("열 번 되돌려"); await page.waitForSelector("#undo:disabled"); await said("[2-9] 단계 되돌렸습니다");
      assert.equal(await pixels(), first, "undone completely");
      while (await page.isEnabled("#redo")) { const lines = await page.textContent("#summary"); await page.click("#redo"); await page.waitForFunction(t => document.getElementById("summary").textContent !== t, lines); }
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

      // Colours (#300): a finger on the wheel is only a preview until it is lifted; one choice is one step to undo.
      const summary = text => page.waitForFunction(t => new RegExp(t).test(document.getElementById("summary").textContent), text).catch(async () => assert.fail(`${name}: "${text}" is not in "${await page.textContent("#summary")}" / "${await page.textContent("#said")}"`));
      const unpainted = () => ![...document.querySelectorAll("#summary li")].some(l => /^글자:.*색/.test(l.textContent)), plain = () => page.evaluate(unpainted); // the crystal is red by now
      const caption = () => page.textContent("#after figcaption"), steady = async want => { await page.click("#undo"); await said("한 단계 되돌렸습니다"); assert.equal(await pixels(), want); };
      const cdp = await context.newCDPSession(page), kept = () => page.evaluate(() => JSON.parse(localStorage.getItem("nexus-studio")));
      const round = async (x, y) => { const b = await page.locator("#wheel").boundingBox(); return { x: b.x + b.width * x, y: b.y + b.height * y }; };
      const finger = async (type, at) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: at ? [await round(...at)] : [] });
      assert.equal(await page.textContent("#pick-title"), "글자의 색");
      await page.locator("#wheel").evaluate(w => w.scrollIntoView({ block: "center" }));
      if (width < 900) {
        const scroll = await page.evaluate(() => scrollY);
        await finger("touchStart", [.7, .5]); await finger("touchMove", [.6, .8]); await finger("touchMove", [.5, .9]);
        await page.waitForFunction(() => /미리보기/.test(document.querySelector("#after figcaption").textContent));
        await page.waitForFunction(() => document.querySelector("#pick-view canvas"));
        assert.notEqual(await pixels(), last, "seen while the finger is down");
        assert.ok(await plain(), "but not applied");
        if (shots) await page.screenshot({ path: `${shots}/${name}-wheel.png` });
        assert.equal(await page.evaluate(() => scrollY), scroll, "the page does not scroll under the finger");
        await finger("touchCancel");
        await page.waitForFunction(() => /승인 전/.test(document.querySelector("#after figcaption").textContent));
        assert.equal(await pixels(), last, "a broken off touch leaves nothing");
        await finger("touchStart", [.7, .5]); await finger("touchMove", [.5, .9]); await finger("touchEnd");
        await summary("글자: .*색 #");
      } else { await page.mouse.move(...Object.values(await round(.7, .5))); await page.mouse.down(); await page.mouse.move(...Object.values(await round(.5, .9)), { steps: 5 }); await page.mouse.up(); await summary("글자: .*색 #"); }
      assert.match(await caption(), /승인 전/);
      const [hue] = await page.$$eval("#hue, #vivid", all => all.map(i => i.valueAsNumber));
      assert.ok(Math.abs(hue - 90) < 4, `the bottom of the wheel is a green: ${hue}`);
      await steady(last);
      await page.fill("#hex", "#0a7"); await page.click("#hex-go"); await summary("색 #00aa77"); // short, with the button
      assert.deepEqual(await page.$$eval("#rgb-line input", all => all.map(i => i.value)), ["0", "170", "119"]);
      await steady(last);
      await page.fill("#hex", "7A1C4E"); await page.press("#hex", "Enter"); await summary("색 자두색 #7a1c4e");
      await page.fill("#hex", "#12"); await page.press("#hex", "Enter"); await said("여섯 자리나 세 자리");
      assert.equal(await page.inputValue("#hex"), "#7a1c4e");
      await page.fill("#rgb-g", "300"); await page.press("#rgb-g", "Enter"); await said("0부터 255까지");
      await page.fill("#rgb-g", "60"); await page.press("#rgb-g", "Enter"); await summary("색 #7a3c4e");
      await page.focus("#bright"); await page.keyboard.press("End"); await summary("색 #ff7da3");
      assert.equal(await page.evaluate(() => document.activeElement.id), "bright", "the keyboard stays on the slider");
      for (const [label, count] of [["기본", 12], ["딥", 12], ["뉴트럴", 12], ["파스텔", 12]]) { await page.click(`#palettes button:has-text("${label}")`); assert.equal(await page.locator("#palette button").count(), count); }
      await page.click('#palette [aria-label^="민트"]'); await summary("색 민트 #b8ead6");
      assert.equal(await page.getAttribute('#palette [aria-label^="민트"]', "aria-pressed"), "true");
      await page.click("#love"); await said("즐겨찾기에 넣었습니다");
      assert.deepEqual((await kept()).loved, ["#b8ead6"]);
      assert.deepEqual((await kept()).recent.slice(0, 4), ["#b8ead6", "#ff7da3", "#7a3c4e", "#7a1c4e"]);
      await page.click("#plain"); await page.waitForFunction(unpainted);
      assert.equal(await pixels(), last);
      await page.click('#recent [data-color="#7a1c4e"]'); await summary("색 자두색");
      // Another part has its own colour, and the one before keeps its own. Said, it lands in the same place.
      await page.click('#parts button:has-text("띠")'); await page.click('#loved [data-color="#b8ead6"]'); await summary("띠: 색 민트.*글자: .*색 자두색|글자: .*색 자두색.*띠: 색 민트");
      assert.match(await page.textContent("#proof"), /지정하지 않은 부분에서 바뀐 픽셀 0개/);
      if (shots) await page.locator("#picker").screenshot({ path: `${shots}/${name}-picker.png` });
      await type("띠를 샵 에프에프 팔팔공공으로"); await said("띠: 색 #ff8800");
      await type("띠를 샵 이이 팔팔공공으로"); await said("숫자 2인지 글자 E인지");
      await type("띠만 원래대로"); await said("원래대로: 띠 전체");
      await page.click('#parts button:has-text("글자")'); await page.click("#plain"); await page.waitForFunction(unpainted);
      assert.equal(await pixels(), last);

      // Enlarged, for a small part under a big finger: the frame of the selected part stays on it.
      await page.click("#zoom");
      const [picture, over, room] = await page.evaluate(() => ["#after canvas", "#after svg", "#after .frame"].map(q => { const b = document.querySelector(q).getBoundingClientRect(); return [b.width, b.height]; }));
      assert.ok(picture[0] > room[0] * 2 && Math.abs(picture[0] - over[0]) < 1 && Math.abs(picture[1] - over[1]) < 1, JSON.stringify([picture, over, room]));
      await page.click("#zoom");

      // Versions, and the same place after the app was closed.
      await type("버전 저장");
      await said("이 기기에 저장했습니다");
      await page.click("#reset"); await said("원본으로 되돌렸습니다");
      assert.equal(await pixels(), first);
      await page.click("#versions button:has-text('불러오기')"); await said("불러왔습니다");
      assert.equal(await pixels(), last);
      await page.reload(); await page.waitForSelector("#work:not([hidden])"); await said("지난번에 고치던 곳");
      assert.equal(await pixels(), last);
      assert.ok((await kept()).recent.length > 4 && (await kept()).loved.length === 1, "recent and favourite colours stay");
      assert.ok(!/data:|base64/.test(await page.evaluate(() => localStorage.getItem("nexus-studio"))), "numbers only");

      await type("원본과 비교해 줘");
      assert.ok(await page.isVisible("#before canvas") && await page.isVisible("#after canvas"));
      for (const size of ["", "200%"]) {
        await page.evaluate(s => { document.documentElement.style.fontSize = s; }, size);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth) <= 0, `${name} ${size}: too wide`);
      }
      await page.evaluate(() => { document.documentElement.style.fontSize = ""; });
      const small = await page.$$eval("button, a, summary, select, input:not([type=range])", all => all.filter(b => b.offsetParent && (b.getBoundingClientRect().height < 43.5 || b.getBoundingClientRect().width < 43.5)).map(b => b.id || b.textContent));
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
        await page.setInputFiles("#file", { name: "x.svg", mimeType: "image/svg+xml", buffer: Buffer.from(SVG) });
        await states(() => /등록되지 않은/.test(document.getElementById("state").textContent));
        await type("gem 붉게"); await said("적용했습니다. gem: 색 빨강");
        await page.fill("#hex", "#123456"); await page.press("#hex", "Enter"); await page.waitForFunction(() => /gem: 색 #123456/.test(document.getElementById("summary").textContent));
        await page.click("#undo"); await said("한 단계 되돌렸습니다");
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
          await states(t => document.getElementById("state").textContent.includes(t), why);
          assert.ok(await page.isHidden("#work"));
        }
        await page.setInputFiles("#file", path.join(ROOT, ab.file));
        await states(id => document.getElementById("state").textContent.includes(`같은 파일입니다: ${id}`), ab.id);
        await type("하늘색 막대를 빨간색으로"); await said("평행사변형: 색 빨강");
        assert.ok(await page.isEnabled("#approve"));
        await page.click("#card-bch"); await states(() => /현재 승인본/.test(document.getElementById("state").textContent));
        await type("BCH 글자를 금색으로"); await said("글자: 색 노랑");
        assert.match(await page.textContent("#proof"), /지정하지 않은 부분에서 바뀐 픽셀 0개/);

        // Photos of the gallery: a ground of many colours, in every format, also with a wrong name. It is always shown.
        const made = await page.evaluate(() => {
          const draw = (w, h) => {
            const c = Object.assign(document.createElement("canvas"), { width: w, height: h }), p = c.getContext("2d"), g = p.createLinearGradient(0, 0, w, h);
            g.addColorStop(0, "#205080"); g.addColorStop(.5, "#c08040"); g.addColorStop(1, "#f0e0d0");
            p.fillStyle = g; p.fillRect(0, 0, w, h); p.fillStyle = "#ffffff"; p.fillRect(w * .1, h * .1, w * .2, h * .2); p.fillStyle = "#c00000"; p.beginPath(); p.arc(w * .5, h * .5, h * .15, 0, 7); p.fill();
            return c;
          };
          return { jpg: draw(4000, 3000).toDataURL("image/jpeg", .9), webp: draw(800, 600).toDataURL("image/webp", .9), png: draw(800, 600).toDataURL("image/png") };
        });
        const bytes = key => Buffer.from(made[key].split(",")[1], "base64");
        for (const [button, field] of [["#photo", "image/*"], ["#browse", ""]]) {
          const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.click(button)]);
          assert.equal(await chooser.element().getAttribute("accept") ?? "", field);
          await chooser.setFiles({ name: "시안.png", mimeType: "image/png", buffer: bytes("webp") }); // a WebP that calls itself PNG
          await states(() => /고른 파일: 시안.png.*등록되지 않은/.test(document.getElementById("state").textContent));
          assert.ok(await page.isVisible("#after canvas"));
        }
        for (const key of ["png", "jpg"]) {
          await page.setInputFiles("#photo-file", { name: `사진.${key}`, mimeType: `image/${key}`, buffer: bytes(key) });
          await states(k => document.getElementById("state").textContent.includes(`고른 파일: 사진.${k}`) && /등록되지 않은/.test(document.getElementById("state").textContent), key);
          assert.ok(await page.isVisible("#after canvas"));
          assert.match(await page.textContent("#why"), /손가락으로 지정/);
        }
        assert.match(await page.textContent("#state"), /4000×3000을 \d+×\d+로 줄여/);
        await type("붉게"); await said("지정해 주세요");
        // Touch: the red disc. Then a loop drawn around the white square. Each gets its name and is spoken to by it.
        const spot = async (x, y) => { const b = await page.locator("#after canvas").boundingBox(); return [b.x + b.width * x, b.y + b.height * y]; };
        await page.click("#mark-touch");
        await page.locator("#after canvas").scrollIntoViewIfNeeded();
        await page.mouse.click(...await spot(.5, .5));
        await page.waitForSelector("#after svg path");
        await page.fill("#area-name", "동그라미"); await page.click("#mark-keep"); await said("'동그라미' 영역을 지정했습니다");
        await type("파랗게 해 줘"); await said("동그라미: 색 파랑");
        assert.match(await page.textContent("#proof"), /지정하지 않은 부분에서 바뀐 픽셀 0개/);
        await page.click("#mark-draw");
        await page.locator("#after canvas").scrollIntoViewIfNeeded();
        await page.mouse.move(...await spot(.08, .08)); await page.mouse.down();
        for (const [x, y] of [[.32, .08], [.32, .32], [.08, .32], [.08, .09]]) await page.mouse.move(...await spot(x, y), { steps: 4 });
        await page.mouse.up();
        await page.waitForSelector("#mark-keep:enabled");
        if (shots) await page.screenshot({ path: `${shots}/${name}-mark.png`, fullPage: true });
        await page.click("#mark-keep"); await said("'영역 2' 영역을 지정했습니다");
        await type("영역 2 어둡게"); await said("영역 2: 밝기 -15%");
        const area = await pixels();
        await type("버전 저장"); await said("이 기기에 저장했습니다");
        await page.click("#controls button:has-text('이 영역 지우기')"); await said("지웠습니다");
        assert.notEqual(await pixels(), area);
        await page.click("#versions button:has-text('불러오기')"); await said("불러왔습니다");
        assert.equal(await pixels(), area, "the version brings its areas back");
        await page.setInputFiles("#photo-file", { name: "사진.jpg", mimeType: "image/jpeg", buffer: bytes("jpg") }); await said("지난번에 고치던 곳");
        assert.equal(await pixels(), area, "and so does the same photo, opened again");
        assert.ok(await page.isDisabled("#approve"));
        const [picture] = await Promise.all([page.waitForEvent("download"), page.click("#download")]);
        assert.deepEqual([...fs.readFileSync(await picture.path()).subarray(1, 4)], [80, 78, 71]);
        for (const [name, buffer, why] of [["IMG.heic", Buffer.from("\0\0\0\x18ftypheic\0\0\0\0mif1heic", "latin1"), "HEIC"], ["a.jpg", bytes("jpg").subarray(0, 40), "손상"], ["a.txt", Buffer.from("hello"), "이미지 파일이 아닙니다"], ["b.jpg", Buffer.alloc(0), "빈 파일"]]) {
          await page.setInputFiles("#photo-file", { name, mimeType: "image/jpeg", buffer });
          await states(t => document.getElementById("state").textContent.includes(t), why);
        }

        // An area on an approved logo travels with the approval.
        await page.click("#card-nexus"); await states(() => /현재 승인본/.test(document.getElementById("state").textContent));
        await page.click("#reset").catch(() => {});
        await page.click("#mark-draw");
        await page.locator("#after .frame").scrollIntoViewIfNeeded(); // the canvas in it is replaced after "처음으로", at any moment
        await page.mouse.move(...await spot(.45, .18)); await page.mouse.down();
        for (const [x, y] of [[.55, .18], [.55, .24], [.45, .24]]) await page.mouse.move(...await spot(x, y), { steps: 3 });
        await page.mouse.up();
        await page.fill("#area-name", "별 끝"); await page.click("#mark-keep"); await said("'별 끝' 영역을 지정했습니다");
        await type("별 끝 파랗게"); await said("별 끝: 색 파랑");
        await page.click("#approve"); await page.waitForSelector("#confirm[open]");
        approval.marked = new URL(await page.getAttribute("#confirm-yes", "href")).searchParams.get("body");
        await page.click("#confirm-no");
      }
      assert.deepEqual(problems, [], name);
      assert.deepEqual([...new Set(asked)], ["raw.githubusercontent.com"], "nothing else is contacted");
      await context.close();
    }));
  } finally { await browser.close(); server.close(); }
  console.log(JSON.stringify(approval));
}
main().catch(error => { console.error(error); process.exit(1); });
