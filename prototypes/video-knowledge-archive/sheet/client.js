// The bridge between the screen (../web/app.js) and server.js. Takes the place of ../web/api.js. Nothing is kept in the browser.
import { records } from "../firebase/web/records.js";
import { sheetStore } from "./store.js";

export const trial = false;
let closed = false;

/** Not the owner, or not any more: nothing that was read before may stay on the screen. */
function close() {
  closed = true;
  document.body.replaceChildren(Object.assign(document.createElement("p"), { id: "closed", className: "notice",
    textContent: "본인만 볼 수 있습니다. 이 화면을 연 Google 계정을 확인하고, 처음이라면 편집기에서 setup을 한 번 실행해 주세요." }));
}

const call = (name, ...args) => new Promise((done, fail) => {
  const bad = code => fail(Object.assign(new Error(code), { code }));
  const late = setTimeout(() => bad("offline"), 90000);
  google.script.run.withFailureHandler(() => { clearTimeout(late); bad("offline"); }).withSuccessHandler(text => {
    clearTimeout(late);
    const got = text ? JSON.parse(text) : { error: "offline" }; // Google sometimes answers with nothing at all.
    if (got.error === "refused") close();
    if (got.error) bad(got.error); else done(got);
  })[name](...args);
});
const { answer } = records(sheetStore(call), "private");

export async function ask(path, method = "GET", body) {
  if (closed) return new Promise(() => {});
  try { return await answer(path, method, body); } catch (error) {
    if (closed) return new Promise(() => {});
    throw Object.assign(new Error("failed"), { code: error.code === "busy" ? "later" : error.code ?? "internal", where: error.where });
  }
}

// The page lives in Google's frame, where following "#library" as an address could leave the page.
document.addEventListener("click", event => {
  const to = event.target.closest?.('a[href^="#"]');
  if (!to) return;
  event.preventDefault();
  location.hash = to.getAttribute("href");
});
