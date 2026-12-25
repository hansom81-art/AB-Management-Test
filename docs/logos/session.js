// Takes the place of the private server's session (prototypes/archive-ui/web/session.js).
// It has the parts of that class the read-only screen uses, and never contacts any server.
import data from "./demo.js";

export class Session {
  readOnly = true;

  constructor({ onLock }) { this.onLock = onLock; }

  async start() {}
  async load() { return data; }
  async check() { return true; }
  touch() {}
  tick() {}
  lock(reason) { this.onLock(reason); }
  end() { this.lock("ended"); }
}
