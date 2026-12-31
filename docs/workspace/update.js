// Brings an installed app up to date by itself (#377). A plain script that needs no other file, so that it still works where the rest of the page could not start.
// It asks for a new version when the app is opened, comes back, or gets its connection back. sw.js downloads one completely before it can wait here.
(() => {
  const workers = navigator.serviceWorker, VERSION = document.documentElement.dataset.version;
  if (!workers) return; // the app still works online
  let registration = null, served = VERSION, left = 0, timer = 0, sent = false;

  /** Reloading now would take something from the person: words typed, a screen inside a frame that this page cannot look into, or the page they are on their way to. */
  const busy = () => Date.now() - left < 10000 || document.documentElement.hasAttribute("data-unsaved") || Boolean(document.querySelector("dialog[open], iframe"))
    || document.activeElement?.matches("input, textarea, select") || [...document.querySelectorAll("input, textarea")].some(f => f.value !== f.defaultValue);

  function settle() {
    if (busy()) return; // tried again on the next screen, on the way back to the app, and when it is opened
    if (served !== VERSION && history.state?.reloaded !== served) { // once per version, so that a broken deployment cannot reload forever
      history.replaceState({ ...history.state, reloaded: served }, "");
      return location.reload();
    }
    if (registration?.waiting && !sent) { clearTimeout(timer); timer = setTimeout(apply, 300); }
  }
  /** The browser can lose the switch for good when the old worker is still at work, as it is while a page loads (#379). So this waits for a quiet moment. */
  function apply() {
    const worker = registration.waiting;
    if (!worker || busy()) return;
    if (document.readyState !== "complete") return settle();
    worker.postMessage("apply");
    sent = true;
    setTimeout(() => {
      sent = false;
      // Lost all the same: asking again does not help, loading again does. Once per window and version.
      if (worker.state !== "installed") return settle();
      if (busy()) return;
      try {
        if (sessionStorage.getItem("ab-workspace.retried") === VERSION) return;
        sessionStorage.setItem("ab-workspace.retried", VERSION);
      } catch { return; } // without a memory it could reload forever
      location.reload();
    }, 3000);
  }
  const watch = worker => worker?.addEventListener("statechange", () => { if (worker.state === "installed") settle(); });
  const ask = () => { if (!sent) workers.controller?.postMessage("version"); };
  function look() {
    ask();
    registration?.update().catch(() => {}); // no connection: the version on this device goes on
    settle();
  }

  workers.addEventListener("message", event => { if (event.data?.version) { served = event.data.version; settle(); } });
  workers.addEventListener("controllerchange", () => { sent = false; ask(); });
  addEventListener("click", event => {
    const link = event.target.closest?.("a[href]");
    if (link && link.target !== "_blank" && !event.defaultPrevented && link.href.split("#")[0] !== location.href.split("#")[0]) left = Date.now();
  });
  addEventListener("pageshow", event => { if (event.persisted) { left = 0; look(); } });
  addEventListener("online", look);
  addEventListener("hashchange", () => setTimeout(settle)); // after the new screen is drawn
  document.addEventListener("visibilitychange", () => { if (!document.hidden) look(); });
  setInterval(() => { if (!document.hidden) look(); }, 10 * 60000);
  workers.register("sw.js").then(found => {
    registration = found;
    watch(found.installing);
    found.addEventListener("updatefound", () => watch(found.installing));
    ask();
    settle();
  }).catch(() => {});
})();
