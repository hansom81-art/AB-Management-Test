// Shows alerts for new work requests. The message holds a kind, a random id and a count. When the owner turned the preview on, also a few listed words (rules.js: gist).
const APP = /^https:\/\/script\.google\.com\/(a\/macros\/[\w.-]+|macros)\/s\/[\w-]+\/exec$/;
const HERE = new URL("./", self.location).href;
const INSTALL = new URL("../../install/", self.location).href;
importScripts("../../install/log.js"); // remembers project alerts on this phone. Work requests are never written there.
importScripts("door.js"); // remembers where the owner's request screen is
const TEXT = {
  new: ["새 업무 요청", "눌러서 내용을 확인하세요."],
  urgent: ["긴급 업무 요청", "눌러서 내용을 확인하세요."],
  again: ["아직 확인하지 않은 업무 요청", "눌러서 내용을 확인하세요."],
  test: ["시험 알림", "눌러서 수신을 기록하세요."],
  stop: ["업무 요청 확인이 멈췄습니다", "새 요청을 놓칠 수 있습니다. 눌러서 원인을 확인하세요."],
  tab: ["시트에 새 탭이 생겼습니다", "새 탭의 요청은 알리지 않습니다. 눌러서 확인하세요."],
  month: ["월별 요청 탭을 확인해 주세요", "이번 달 요청을 놓칠 수 있습니다. 눌러서 확인하세요."],
  day: ["업무 요청 알림이 정상 작동 중입니다", ""],
};

self.addEventListener("install", () => self.skipWaiting());
/** A project was deployed and checked (#211). Its name and result are public. The address is built here, never taken from the message. */
function release(m) {
  const cut = (text, n) => String(text ?? "").slice(0, n), row = { e: m.e, p: m.p, sent: m.s, got: Date.now() };
  return Promise.all([
    self.registration.showNotification(cut(m.t, 80) || "앱이 준비되었습니다", {
      body: cut(m.b, 200), lang: "ko", tag: `app-${m.p}`, renotify: true, requireInteraction: true, vibrate: [300, 150, 300],
      icon: "../icons/ab-2-192.png", timestamp: m.s, data: { p: m.p, e: m.e },
    }),
    self.releaseLog.got(row).catch(() => {}),
  ]);
}
self.addEventListener("push", event => {
  let m = {};
  try { m = event.data.json(); } catch { /* still show something: a silent push loses the permission */ }
  if (m.k === "app" && [m.p, m.e].every(x => /^[a-z0-9-]{1,80}$/.test(x))) return event.waitUntil(release(m));
  const quiet = m.k === "day", [title, body] = Object.hasOwn(TEXT, m.k) ? TEXT[m.k] : TEXT.new;
  const count = m.n > 1 || quiet ? `미확인 ${Number(m.n) || 0}건. ` : m.c > 1 ? `${Number(m.c)}번째 알림. ` : "";
  const words = m.r && typeof m.b === "string" ? m.b.slice(0, 60) : "";
  if (APP.test(m.u)) event.waitUntil(self.requestDoor.set(m.u).catch(() => {}));
  event.waitUntil(self.registration.showNotification(title, {
    body: (count + (words || body)).trim(), lang: "ko", tag: m.r ?? m.k ?? "new", renotify: !quiet, silent: quiet, requireInteraction: !quiet,
    ...(quiet ? {} : { vibrate: [400, 150, 400, 150, 700] }), icon: "../icons/ab-2-192.png", timestamp: m.s,
    data: { r: m.r, s: m.s, g: Date.now(), u: APP.test(m.u) ? m.u : null },
  }));
});
self.addEventListener("notificationclick", event => {
  const { r, s, g, u, p, e } = event.notification.data ?? {};
  event.notification.close();
  if (p) return event.waitUntil(Promise.all([self.clients.openWindow(`${INSTALL}?p=${p}&e=${e}`), self.releaseLog.opened(e, Date.now()).catch(() => {})]));
  const query = new URLSearchParams(Object.entries({ r, s, g }).filter(([, v]) => v != null));
  event.waitUntil(self.clients.openWindow(u ? `${u}?${query}` : HERE));
});
