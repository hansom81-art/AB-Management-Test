// Lets every window of the app on this device use one read, also after a restart.
const NAME = "nexus-feed";
const PATIENCE = 45e3; // a window that hangs must not stop the others for good

export class Share {
  /** Both may be missing or refuse, for example in a private window. Then each window works alone. */
  constructor({ storage = null, locks = null } = {}) { Object.assign(this, { storage, locks }); }

  load() {
    try { return JSON.parse(this.storage.getItem(NAME)); } catch { return null; }
  }

  save(pack) {
    try { this.storage.setItem(NAME, JSON.stringify(pack)); } catch {
      try { this.storage?.removeItem(NAME); } catch { /* nothing is shared */ }
    }
  }

  owns(event) { return event.key === NAME && Boolean(event.newValue); }

  /** Runs `job` while no other window does. */
  async alone(job) {
    let started = false;
    const once = () => { started = true; return job(); };
    if (!this.locks) return once();
    try {
      return await this.locks.request(NAME, { signal: AbortSignal.timeout(PATIENCE) }, once);
    } catch (err) {
      if (started) throw err;
      return once();
    }
  }
}

/** The only place that keeps records on the device. What may be kept is decided by Feed.pack(). */
export function ofDevice() {
  let storage = null;
  try { storage = localStorage; } catch { /* refused: nothing is shared */ }
  return new Share({ storage, locks: navigator.locks });
}

/**
 * Looks at the shared state file, and asks GitHub's API only if Feed.due() says so or the user did.
 * `check`, `gap`, `auto`: see Feed.due(). `active`: tells whether some work is running. `seen`: called when records are ready to show.
 * True: GitHub's API was asked.
 */
export function readOnce(feed, share, { check = null, gap = 0, runs = false, auto = false, active = () => false, seen = () => {} } = {}) {
  return share.alone(async () => {
    feed.adopt(share.load());
    const first = !feed.at;
    if (await feed.look()) seen();
    const due = !(feed.error?.until > feed.now()) && feed.due({ gap, auto, first, active: active() });
    if (due) {
      await feed.read({ check, runs });
      feed.settle();
    } else if (runs && !feed.error && feed.runsDue()) {
      await feed.readRuns(); // opening the map right after a read must cost one request, not a whole read again
    } else {
      if (feed.shared) share.save(feed.pack());
      return false;
    }
    share.save(feed.pack());
    return true;
  });
}
