import * as parts from "./code.js";
// Turns on alerts on this phone and hands the registration to the user's own script. Keeps nothing.
const $ = id => document.getElementById(id);
const say = (text, ready = false) => { $("text").textContent = text; $("on").hidden = !ready; };
const given = new URLSearchParams(location.hash.slice(1)), app = given.get("app") ?? "", key = given.get("key") ?? "";
const APP = /^https:\/\/script\.google\.com\/(a\/macros\/[\w.-]+|macros)\/s\/[\w-]+\/exec$/;
const code = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

async function turnOn() {
  $("on").disabled = true;
  try {
    const answer = await Notification.requestPermission();
    if (answer !== "granted") return say("알림이 허용되지 않았습니다. 주소창 왼쪽 단추 → 권한 → 알림을 허용으로 바꾸고 다시 눌러 주세요.", true);
    await navigator.serviceWorker.register("sw.js");
    const worker = await navigator.serviceWorker.ready;
    await (await worker.pushManager.getSubscription())?.unsubscribe(); // an old one may belong to another key
    const { endpoint, keys } = (await worker.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key })).toJSON();
    say("켰습니다. 등록 화면으로 이동합니다.");
    location.href = `${app}?sub=${code(new TextEncoder().encode(JSON.stringify({ endpoint, ...keys })))}`;
  } catch (error) {
    say(`알림을 켜지 못했습니다: ${error.message}`, true);
  } finally { $("on").disabled = false; }
}

if (!APP.test(app) || !/^[\w-]{87}$/.test(key)) {
  say("이미 설치했으면 업무 요청 화면의 설정에서 ‘이 휴대폰에서 알림 받기’를 눌러 주세요. 처음이면 아래 순서로 설치하세요.");
  $("setup").hidden = false;
} else if (!("serviceWorker" in navigator && "PushManager" in window && "Notification" in window)) say("이 브라우저는 알림을 지원하지 않습니다. Chrome에서 열어 주세요.");
else say("이 휴대폰에서 새 업무 요청의 알림을 받습니다.", true);
$("on").addEventListener("click", turnOn);
for (const button of document.querySelectorAll("[data-copy]")) {
  button.addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(parts[button.dataset.copy]); say("복사했습니다."); } catch { say("복사하지 못했습니다. PC의 Chrome에서 다시 눌러 주세요."); }
  });
}
