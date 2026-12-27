// What this device received and opened. Public project names and times only. Shared by the alert's service worker, the install
// page and NEXUS, which live on one origin. Nothing is sent anywhere. A plain script, so that a service worker can import it.
self.releaseLog = (() => {
  const KEEP = 50;
  const work = (mode, use) => new Promise((ok, no) => {
    const ask = indexedDB.open("ab-releases", 1);
    ask.onupgradeneeded = () => ask.result.createObjectStore("log", { keyPath: "e" });
    ask.onerror = () => no(ask.error);
    ask.onsuccess = () => {
      const db = ask.result, change = db.transaction("log", mode), out = use(change.objectStore("log"));
      change.oncomplete = () => { db.close(); ok(out && out.result); };
      change.onabort = change.onerror = () => { db.close(); no(change.error); };
    };
  });
  const all = async () => (await work("readonly", s => s.getAll())).sort((a, b) => b.got - a.got);
  return {
    all,
    /** The same alert may come twice: the first arrival stays. */
    async got(row) {
      await work("readwrite", s => { const old = s.get(row.e); old.onsuccess = () => { if (!old.result) s.put(row); }; });
      const extra = (await all()).slice(KEEP);
      if (extra.length) await work("readwrite", s => { for (const x of extra) s.delete(x.e); });
    },
    opened: (e, at) => work("readwrite", s => { const old = s.get(e); old.onsuccess = () => { if (old.result && !old.result.opened) s.put({ ...old.result, opened: at }); }; }),
  };
})();
