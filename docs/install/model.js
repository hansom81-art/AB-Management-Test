// Reads projects.json. No screen here, so the tests run it as it is.
export const HOME = "https://hansom81-art.github.io/AB-Management-Test/";
/** Where an installation may lead. Files come from this owner's official releases only. */
const FILE = /^https:\/\/github\.com\/hansom81-art\/[\w.-]+\/releases\/download\/[\w.%+-]+\/[\w.%+-]+$/;
const STORE = /^https:\/\/(play\.google\.com\/store\/apps\/details\?id=[\w.]+|apps\.microsoft\.com\/detail\/\w+)$/;
export const STAGE = { trial: ["시험판", "ask"], final: ["완료", "ok"], building: ["준비 중", ""] };

/** The address behind the button, or null when it is not one that was checked. */
export function target(p) {
  if (p.kind === "pwa" || p.kind === "web") return /^[a-z][a-z-]*\/$/.test(p.path) ? `../${p.path}` : null;
  if (p.kind === "file") return FILE.test(p.url) && /^[0-9a-f]{64}$/.test(p.sha256) ? p.url : null;
  return p.kind === "store" && STORE.test(p.url) ? p.url : null;
}
export const find = (data, id) => data.projects.find(p => p.id === id) ?? null;
export const latest = (data, id) => data.events.filter(e => e.project === id).sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0] ?? null;
export function system(agent) {
  if (/Android/i.test(agent)) return "Android";
  if (/iPhone|iPad/i.test(agent)) return "iOS";
  if (/Windows/i.test(agent)) return "Windows";
  return /Mac OS X/i.test(agent) ? "macOS" : "Linux";
}
/** One step for a browser that offers no install button. */
export function byHand(agent) {
  if (/KAKAOTALK|NAVER\(|Instagram|FBAN|FBAV|Line\//i.test(agent)) return "다른 앱 안에서 열린 화면입니다. 메뉴의 ‘다른 브라우저로 열기’를 누르면 설치 버튼이 나옵니다.";
  const os = system(agent);
  if (os === "iOS") return "‘앱 열기’를 누른 뒤 Safari의 공유 버튼에서 ‘홈 화면에 추가’를 누르세요.";
  if (/SamsungBrowser/i.test(agent)) return "‘앱 열기’를 누른 뒤 메뉴(≡)에서 ‘현재 페이지 추가 → 홈 화면’을 누르세요.";
  if (os === "Android") return "‘앱 열기’를 누른 뒤 메뉴(⋮)에서 ‘홈 화면에 추가’를 누르세요.";
  if (/Firefox/i.test(agent)) return "이 브라우저는 앱 설치를 지원하지 않습니다. 아래 주소를 복사해 Chrome이나 Edge에서 여세요.";
  return "‘앱 열기’를 누른 뒤 Chrome이나 Edge의 주소창 오른쪽에 있는 설치 단추를 누르세요.";
}
