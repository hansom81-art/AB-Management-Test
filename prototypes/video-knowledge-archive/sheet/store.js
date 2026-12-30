// The owner's private sheet as a store for ../firebase/web/records.js. call(name, ...args) runs a function of server.js.
// Every request takes about a second, so what is asked at the same moment goes in one, and so does a whole backup.
import { fail } from "../firebase/web/model.js";

const NONE = { rev: "", text: null };
const flat = key => key.length === 2 ? key[1] : `${key[1]}/${key[3]}`;
const parsed = text => text === null ? null : JSON.parse(text);

export function sheetStore(call) {
  let asked = null;
  function read(key) {
    if (!asked) {
      const keys = new Set();
      asked = { keys, got: Promise.resolve().then(async () => {
        asked = null;
        return new Map((await call("bchRead", JSON.stringify([...keys]))).docs.map(d => [d.key, d]));
      }) };
    }
    asked.keys.add(key);
    return asked.got.then(docs => docs.get(key) ?? NONE);
  }

  /** All videos, or everything, as it was at one moment. */
  async function whole(all) {
    for (let n = 0; n < 5; n += 1) {
      const docs = new Map();
      let got = { mark: "" };
      for (const tab of all ? [0, 1] : [0]) {
        for (let from = 2; from && !got.changed; from = got.next) {
          got = await call("bchPage", tab, from, got.mark);
          if (!got.changed) got.docs.forEach(d => docs.set(d.key, d));
        }
      }
      if (!got.changed) return docs;
    }
    return fail("busy");
  }

  /** One piece of work: what it read, with the marks, and what it wants to write. above: how to read what it has not seen. */
  function piece(above) {
    const read = new Map(), writes = new Map();
    const get = async key => {
      if (!writes.has(key) && !read.has(key)) read.set(key, await above(key));
      return writes.has(key) ? writes.get(key) : read.get(key).text;
    };
    const set = (key, d) => { writes.set(key, d && JSON.stringify(d)); };
    const tx = { get: async key => parsed(await get(flat(key))), set: (key, d) => set(flat(key), d), delete: key => set(flat(key), null),
      // records.js has always read a document before it updates it.
      update: (key, d) => { const at = flat(key); set(at, { ...parsed(writes.has(at) ? writes.get(at) : read.get(at).text), ...d }); } };
    return { read, writes, get, tx };
  }

  /** Again from the start when somebody else changed what was read. make: a fresh piece. */
  async function saved(make, work) {
    for (let n = 0; n < 5; n += 1) {
      const mine = await make(), out = await work(mine);
      if (!mine.writes.size) return out;
      const reads = Object.fromEntries([...mine.read].map(([k, d]) => [k, d.rev]));
      if (!(await call("bchWrite", JSON.stringify({ reads, writes: Object.fromEntries(mine.writes) }))).changed) return out;
    }
    return fail("busy");
  }

  const videos = docs => [...docs].filter(([key, d]) => !key.includes("/") && d.text !== null).map(([id, d]) => ({ id, d: JSON.parse(d.text) }));

  /** A store whose changes stay in one piece until all of the work is done. */
  const inside = (outer, docs) => ({
    get: outer.tx.get,
    list: async () => videos(new Map([...docs, ...[...outer.writes].map(([key, text]) => [key, { text }])])),
    async change(work) {
      const inner = piece(async key => ({ text: await outer.get(key) })), out = await work(inner.tx);
      inner.writes.forEach((text, key) => outer.writes.set(key, text)); // Not when the work failed.
      return out;
    },
  });

  return {
    get: async key => parsed((await read(flat(key))).text),
    list: async () => videos(await whole(false)),
    change: work => saved(() => piece(read), mine => work(mine.tx)),
    together(work, all = false) {
      let docs;
      return saved(async () => {
        docs = await whole(all);
        return piece(async key => docs.get(key) ?? (all || !key.includes("/") ? NONE : read(key))); // A video that is not in the list is not there.
      }, mine => work(inside(mine, docs)));
    },
  };
}
