// Shows alerts for new work requests. The message holds a kind, a random id and a count, never the request itself.
const APP = /^https:\/\/script\.google\.com\/(a\/macros\/[\w.-]+|macros)\/s\/[\w-]+\/exec$/;
const HERE = new URL("./", self.location).href;
const TEXT = {
  new: ["새 업무 요청", "눌러서 내용을 확인하세요."],
  urgent: ["긴급 업무 요청", "눌러서 내용을 확인하세요."],
  again: ["아직 확인하지 않은 업무 요청", "눌러서 내용을 확인하세요."],
  test: ["시험 알림", "눌러서 수신을 기록하세요."],
  stop: ["업무 요청 확인이 멈췄습니다", "새 요청을 놓칠 수 있습니다. 눌러서 원인을 확인하세요."],
  tab: ["시트에 새 탭이 생겼습니다", "새 탭의 요청은 알리지 않습니다. 눌러서 확인하세요."],
  day: ["업무 요청 알림이 정상 작동 중입니다", ""],
};

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("push", event => {
  let m = {};
  try { m = event.data.json(); } catch { /* still show something: a silent push loses the permission */ }
  const quiet = m.k === "day", [title, body] = Object.hasOwn(TEXT, m.k) ? TEXT[m.k] : TEXT.new;
  const count = m.n > 1 || quiet ? `미확인 ${Number(m.n) || 0}건. ` : m.c > 1 ? `${Number(m.c)}번째 알림. ` : "";
  event.waitUntil(self.registration.showNotification(title, {
    body: (count + body).trim(), lang: "ko", tag: m.r ?? m.k ?? "new", renotify: !quiet, silent: quiet, requireInteraction: !quiet,
    ...(quiet ? {} : { vibrate: [400, 150, 400, 150, 700] }), icon: "../icons/ab-2-192.png", timestamp: m.s,
    data: { r: m.r, s: m.s, g: Date.now(), u: APP.test(m.u) ? m.u : null },
  }));
});
self.addEventListener("notificationclick", event => {
  const { r, s, g, u } = event.notification.data ?? {};
  event.notification.close();
  const query = new URLSearchParams(Object.entries({ r, s, g }).filter(([, v]) => v != null));
  event.waitUntil(self.clients.openWindow(u ? `${u}?${query}` : HERE));
});
