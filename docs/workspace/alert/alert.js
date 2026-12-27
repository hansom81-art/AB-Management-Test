import * as parts from "./code.js";
// Turns on alerts on this phone and hands the registration to the user's own script. Keeps only the address of that script (door.js).
const $ = id => document.getElementById(id);
const say = (text, ready = false) => { $("text").textContent = text; $("on").hidden = !ready; };
const given = new URLSearchParams(location.hash.slice(1)), app = given.get("app") ?? "", key = given.get("key") ?? "", gone = given.get("gone");
const APP = /^https:\/\/script\.google\.com\/(a\/macros\/[\w.-]+|macros)\/s\/[\w-]+\/exec$/;
const code = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** The likely cause and what to do, or null. The same list is in the script (trouble.json). */
const known = text => parts.trouble.find(t => t.match.some(m => text.toLowerCase().includes(m)));
const UNSUPPORTED = "이 브라우저는 알림을 지원하지 않습니다. Chrome에서 열어 주세요.";
/** What would stop the registration, found before anything is asked. */
function obstacle() {
  if (/KAKAOTALK|NAVER\(|Instagram|FBAN|FBAV|Line\//i.test(navigator.userAgent)) return "다른 앱 안에서 열린 화면입니다. 메뉴에서 ‘다른 브라우저로 열기’를 눌러 Chrome에서 여세요.";
  if (!("serviceWorker" in navigator && "PushManager" in window && "Notification" in window)) return UNSUPPORTED;
  if (Notification.permission === "denied") return DENIED;
  return null;
}
const DENIED = "알림이 허용되지 않았습니다. 주소창 왼쪽 단추 → 권한 → 알림을 허용으로 바꾸고 다시 눌러 주세요.";

/** This browser already has a registration made for this script, as far as the browser can tell. */
function usable(old) {
  const mine = old?.options?.applicationServerKey;
  return !!mine && code(new Uint8Array(mine)) === key && !/^https:\/\/[^/]*\.invalid\//.test(old.endpoint);
}
/**
 * A script from before #186 gives no list of dead addresses. It keeps the address this phone gives up and then reports the new
 * registration as expired, so registering again only repeats the message. The script has to be replaced instead.
 */
async function outdated() {
  if (gone != null) return false;
  return usable(await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription());
}
function showUpdate(text) {
  say(text);
  $("update").hidden = false;
  if (APP.test(app)) { $("back").href = app; $("back").hidden = false; }
}
const OUTDATED = "이 휴대폰은 이미 등록되어 있어 그대로 두었습니다. 업무 요청 화면이 이전 코드로 실행되고 있어, 다시 등록하면 만료 문구가 또 나옵니다. 다시 등록하지 말고 아래 순서로 코드를 한 번만 바꿔 주세요.";

/** The registration to use, and the one it replaces. A working one is kept: replacing it leaves a dead address in the script. */
async function subscription(manager) {
  const old = await manager.getSubscription();
  if (usable(old)) {
    const id = code(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(old.endpoint))).slice(0, 6));
    if (!(gone ?? "").split(",").includes(id)) return { now: old };
  }
  await old?.unsubscribe();
  return { now: await manager.subscribe({ userVisibleOnly: true, applicationServerKey: key }), was: old?.endpoint };
}

async function turnOn() {
  $("on").disabled = true;
  try {
    const answer = await Notification.requestPermission();
    if (answer !== "granted") return say(DENIED, true);
    await navigator.serviceWorker.register("sw.js");
    const worker = await navigator.serviceWorker.ready;
    const { now, was } = await subscription(worker.pushManager), { endpoint, keys } = now.toJSON();
    say("켰습니다. 등록 화면으로 이동합니다.");
    location.href = `${app}?sub=${code(new TextEncoder().encode(JSON.stringify({ endpoint, ...keys, was })))}`;
  } catch (error) {
    const help = known(`${error.name} ${error.message}`);
    say(`알림을 켜지 못했습니다: ${error.message}${help ? ` ${help.cause} ${help.fix}` : ""}`, true);
  } finally { $("on").disabled = false; }
}

if (location.hash === "#update") showUpdate("이미 설치한 코드를 새 코드로 바꾸는 순서입니다.");
else if (!APP.test(app) || !/^[\w-]{87}$/.test(key)) {
  say("이미 설치했으면 업무 요청 화면의 설정에서 ‘이 휴대폰에서 알림 받기’를 눌러 주세요. 처음이면 아래 순서로 설치하세요.");
  const kept = await self.requestDoor.get().catch(() => null);
  if (APP.test(kept)) {
    say("업무 요청 화면은 Google 로그인 뒤에 열립니다.");
    $("open").href = kept;
    $("open").hidden = false;
  } else $("setup").hidden = $("update").hidden = false;
} else if (obstacle()) say(obstacle(), obstacle() === DENIED);
else if (await outdated().catch(() => false)) showUpdate(OUTDATED);
else say("이 휴대폰에서 새 업무 요청의 알림을 받습니다.", true);
$("on").addEventListener("click", turnOn);
if (APP.test(app)) self.requestDoor.set(app).catch(() => {});
for (const button of document.querySelectorAll("[data-copy]")) {
  button.addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(parts[button.dataset.copy]); say("복사했습니다."); } catch { say("복사하지 못했습니다. PC의 Chrome에서 다시 눌러 주세요."); }
  });
}
for (const place of document.querySelectorAll(".version")) place.textContent = `지금 배포된 ${/코드 버전 \w+/.exec(parts.code)[0]}. 붙여 넣은 코드의 첫 줄과 같아야 합니다.`;
$("trouble").addEventListener("input", event => {
  const text = event.target.value.trim(), help = known(text);
  $("answer").hidden = !text;
  $("answer").textContent = help ? `${help.cause} ${help.fix}` : "아는 오류가 아닙니다. 문구와 줄 번호를 GPT나 Claude에게 알려 주세요.";
});
