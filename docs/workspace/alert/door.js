// The address of the owner's own request screen, kept on this phone so that AB WORKSPACE can open it (#256). Google lets only the owner in.
// Nothing about a request is kept here and nothing is sent. A plain script, so that the service worker can import it.
self.requestDoor = (() => {
  const work = (mode, use) => new Promise((ok, no) => {
    const ask = indexedDB.open("ab-requests", 1);
    ask.onupgradeneeded = () => ask.result.createObjectStore("door");
    ask.onerror = () => no(ask.error);
    ask.onsuccess = () => {
      const db = ask.result, change = db.transaction("door", mode), out = use(change.objectStore("door"));
      change.oncomplete = () => { db.close(); ok(out.result); };
      change.onabort = change.onerror = () => { db.close(); no(change.error); };
    };
  });
  return { get: () => work("readonly", s => s.get("app")), set: app => work("readwrite", s => s.put(app, "app")) };
})();
