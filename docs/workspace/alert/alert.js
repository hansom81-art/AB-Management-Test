import * as parts from "./code.js";
// Turns on alerts on this phone and hands the registration to the user's own script. Keeps nothing.
const $ = id => document.getElementById(id);
const say = (text, ready = false) => { $("text").textContent = text; $("on").hidden = !ready; };
const given = new URLSearchParams(location.hash.slice(1)), app = given.get("app") ?? "", key = given.get("key") ?? "";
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

async function turnOn() {
  $("on").disabled = true;
  try {
    const answer = await Notification.requestPermission();
    if (answer !== "granted") return say(DENIED, true);
    await navigator.serviceWorker.register("sw.js");
    const worker = await navigator.serviceWorker.ready;
    await (await worker.pushManager.getSubscription())?.unsubscribe(); // an old one may belong to another key
    const { endpoint, keys } = (await worker.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key })).toJSON();
    say("켰습니다. 등록 화면으로 이동합니다.");
    location.href = `${app}?sub=${code(new TextEncoder().encode(JSON.stringify({ endpoint, ...keys })))}`;
  } catch (error) {
    const help = known(`${error.name} ${error.message}`);
    say(`알림을 켜지 못했습니다: ${error.message}${help ? ` ${help.cause} ${help.fix}` : ""}`, true);
  } finally { $("on").disabled = false; }
}

if (!APP.test(app) || !/^[\w-]{87}$/.test(key)) {
  say("이미 설치했으면 업무 요청 화면의 설정에서 ‘이 휴대폰에서 알림 받기’를 눌러 주세요. 처음이면 아래 순서로 설치하세요.");
  $("setup").hidden = false;
} else if (obstacle()) say(obstacle(), obstacle() === DENIED);
else say("이 휴대폰에서 새 업무 요청의 알림을 받습니다.", true);
$("on").addEventListener("click", turnOn);
for (const button of document.querySelectorAll("[data-copy]")) {
  button.addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(parts[button.dataset.copy]); say("복사했습니다."); } catch { say("복사하지 못했습니다. PC의 Chrome에서 다시 눌러 주세요."); }
  });
}
$("version").textContent = `지금 배포된 ${/코드 버전 \w+/.exec(parts.code)[0]}. 붙여 넣은 코드의 첫 줄과 같아야 합니다.`;
$("trouble").addEventListener("input", event => {
  const text = event.target.value.trim(), help = known(text);
  $("answer").hidden = !text;
  $("answer").textContent = help ? `${help.cause} ${help.fix}` : "아는 오류가 아닙니다. 문구와 줄 번호를 GPT나 Claude에게 알려 주세요.";
});
