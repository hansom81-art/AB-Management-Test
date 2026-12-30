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

// Always at hand, and on this page alone: the other stores of the archive keep records elsewhere. tests/test_video_sheet.py holds it to what the code does.
const part = (name, props, ...inside) => { const node = Object.assign(document.createElement(name), props); node.append(...inside); return node; };
document.querySelector("header").append(part("details", { id: "privacy" }, part("summary", {}, "개인정보와 저장 위치"), part("div", {}, part("ul", {}, ...[
  "저장하는 것: 내가 넣은 영상 주소, 제목, 분석, 검수, 메모. 본인 확인을 위해 내 계정의 메일 주소를 이 스크립트의 설정에 둡니다.",
  "저장하는 곳: 내 Google 드라이브의 ‘BCH 영상 보관함 (비공개)’ 시트 하나. 다른 드라이브 파일은 열 수 없습니다.",
  "보내지 않는 것: 다른 서비스, 개발자, AI로 자동으로 보내지 않습니다. 광고와 통계 수집도 없습니다. 링크를 열거나 복사한 글을 붙여 넣으면 그 서비스로 갑니다.",
  "백업: ‘전체 내보내기’를 누를 때만 이 기기에 파일로 저장합니다. 드라이브에 자동 백업하지 않습니다.",
  "삭제: 시트에서 바로 지우지만 시트의 버전 기록과 내려받은 백업에는 남을 수 있습니다.",
  "넣지 않을 것: 병원·환자 자료, 다른 사람의 개인정보, 비밀번호. 시트를 공유하면 공유받은 사람도 봅니다.",
].map(words => part("li", {}, words))))));

// The page lives in Google's frame, where following "#library" as an address could leave the page.
document.addEventListener("click", event => {
  const to = event.target.closest?.('a[href^="#"]');
  if (!to) return;
  event.preventDefault();
  location.hash = to.getAttribute("href");
});
