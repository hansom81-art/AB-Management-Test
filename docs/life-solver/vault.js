// Keeps everything on this phone, encrypted with the user's passphrase (PBKDF2-SHA-256 and AES-256-GCM).
// Other apps share this site's address, so what is stored must be unreadable without the passphrase.
// The key exists only in memory. A forgotten passphrase cannot be recovered.
const DB = "life-solver", STORE = "sealed", ROUNDS = 600_000, FORMAT = "life-solver-backup", MOST_ROUNDS = 5_000_000;
export const SHORTEST = 10;

const bytes = text => new TextEncoder().encode(text);
const done = request => new Promise((yes, no) => { request.onsuccess = () => yes(request.result); request.onerror = () => no(request.error); });

function database() {
  const request = indexedDB.open(DB, 1);
  request.onupgradeneeded = () => request.result.createObjectStore(STORE);
  return done(request);
}
/** One all-or-nothing transaction. `work` may only wait for the store's own requests. */
async function transact(mode, work) {
  const db = await database();
  try {
    const t = db.transaction(STORE, mode, { durability: "strict" });
    const end = new Promise((yes, no) => { t.oncomplete = yes; t.onabort = () => no(t.error ?? new Error("저장이 취소되었습니다")); });
    end.catch(() => {}); // reported below, also when work() fails first
    let result;
    try { result = await work(t.objectStore(STORE)); } catch (error) { try { t.abort(); } catch { /* already over */ } throw error; }
    await end;
    return result;
  } finally { db.close(); }
}

async function derive(passphrase, { salt, rounds }) {
  const raw = await crypto.subtle.importKey("raw", bytes(passphrase.normalize("NFC")), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt, iterations: rounds }, raw,
    { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}
/** `name` is bound to the content, so one record cannot be passed off as another. */
async function seal(key, name, data) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  return { iv, data: new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: bytes(name) }, key, data)) };
}
const unseal = (key, name, box) => crypto.subtle.decrypt({ name: "AES-GCM", iv: box.iv, additionalData: bytes(name) }, key, box.data);
const readDoc = async (key, box) => JSON.parse(new TextDecoder().decode(await unseal(key, "doc", box)));

export class Conflict extends Error {}
export class WrongPassphrase extends Error { constructor() { super("암호가 다릅니다"); } }

export const exists = async () => Boolean(await transact("readonly", s => done(s.get("lock"))));

/** An opened vault. Drop the object to lock it. */
class Vault {
  #key; #rev;
  constructor(key, rev, doc) { this.#key = key; this.#rev = rev; this.doc = doc; }

  /** Saves all or nothing. Another window's newer data is never overwritten. */
  async save(doc, { add = {}, remove = [] } = {}) {
    const box = await seal(this.#key, "doc", bytes(JSON.stringify(doc)));
    const photos = await Promise.all(Object.entries(add).map(async ([id, blob]) =>
      [`photo:${id}`, await seal(this.#key, `photo:${id}`, await blob.arrayBuffer())]));
    const rev = crypto.randomUUID();
    await transact("readwrite", async s => {
      if ((await done(s.get("doc")))?.rev !== this.#rev) throw new Conflict("다른 창에서 먼저 바뀌었습니다");
      s.put({ ...box, rev }, "doc");
      for (const [name, sealed] of photos) s.put(sealed, name);
      for (const id of remove) s.delete(`photo:${id}`);
    });
    this.#rev = rev;
    this.doc = doc;
  }
  async reload() {
    const box = await transact("readonly", s => done(s.get("doc")));
    if (!box) throw new Error("저장한 자료가 없습니다");
    this.doc = await readDoc(this.#key, box);
    this.#rev = box.rev;
  }
  async photo(id) {
    const box = await transact("readonly", s => done(s.get(`photo:${id}`)));
    if (!box) throw new Error("사진이 없습니다");
    return new Blob([await unseal(this.#key, `photo:${id}`, box)], { type: "image/jpeg" });
  }
}

export async function setup(passphrase, doc) {
  if (passphrase.length < SHORTEST) throw new Error(`암호는 ${SHORTEST}자 이상으로 정하세요`);
  const lock = { salt: crypto.getRandomValues(new Uint8Array(16)), rounds: ROUNDS };
  const key = await derive(passphrase, lock), box = await seal(key, "doc", bytes(JSON.stringify(doc))), rev = crypto.randomUUID();
  await transact("readwrite", async s => {
    if (await done(s.get("lock"))) throw new Error("이미 저장한 자료가 있습니다");
    s.put(lock, "lock");
    s.put({ ...box, rev }, "doc");
  });
  return new Vault(key, rev, doc);
}

async function enter(passphrase, lock, box) {
  const key = await derive(passphrase, lock);
  try { return [key, await readDoc(key, box)]; } catch { throw new WrongPassphrase(); }
}
export async function unlock(passphrase) {
  const [lock, box] = await transact("readonly", async s => [await done(s.get("lock")), await done(s.get("doc"))]);
  if (!lock || !box) throw new Error("저장한 자료가 없습니다");
  const [key, doc] = await enter(passphrase, lock, box);
  return new Vault(key, box.rev, doc);
}

export const erase = () => transact("readwrite", s => done(s.clear()));

// Backup: the encrypted records as they are. The file cannot be read without the passphrase.

function encode(data) {
  let text = "";
  for (let i = 0; i < data.length; i += 0x8000) text += String.fromCharCode(...data.subarray(i, i + 0x8000));
  return btoa(text);
}
const decode = text => Uint8Array.from(atob(text), c => c.charCodeAt(0));
const pack = box => ({ iv: encode(box.iv), data: encode(box.data) });
const unpack = box => ({ iv: decode(box.iv), data: decode(box.data) });

export async function backup() {
  const [names, boxes] = await transact("readonly", s => Promise.all([done(s.getAllKeys()), done(s.getAll())]));
  const all = Object.fromEntries(names.map((n, i) => [n, boxes[i]]));
  const parts = names.filter(n => n.startsWith("photo:")).map(n => [n, pack(all[n])]);
  return new Blob([JSON.stringify({ format: FORMAT, version: 1, salt: encode(all.lock.salt), rounds: all.lock.rounds,
    doc: pack(all.doc), photos: Object.fromEntries(parts) })], { type: "application/json" });
}

/** Opens a whole backup file without storing anything: every record and photo, or an error. */
async function openBackup(text, passphrase) {
  let file, lock, doc, photos;
  try {
    file = JSON.parse(text);
    if (file.format !== FORMAT || file.version !== 1 || !Number.isInteger(file.rounds) || file.rounds < 1 || file.rounds > MOST_ROUNDS) throw 0;
    lock = { salt: decode(file.salt), rounds: file.rounds };
    doc = unpack(file.doc);
    photos = Object.entries(file.photos).map(([name, box]) => [name, unpack(box)]);
  } catch { throw new Error("LIFE SOLVER 백업 파일이 아니거나 손상되었습니다"); }
  const [key, value] = await enter(passphrase, lock, doc), blobs = {};
  try {
    for (const [name, box] of photos) {
      if (!name.startsWith("photo:")) throw 0;
      blobs[name.slice(6)] = new Blob([await unseal(key, name, box)], { type: "image/jpeg" });
    }
  } catch { throw new Error("백업의 사진이 손상되었습니다. 아무것도 바꾸지 않았습니다"); }
  return { key, value, lock, doc, photos, blobs };
}
export const isBackup = value => value?.format === FORMAT;
/** What is in a backup, for bringing it in next to what is already here. Nothing is stored. */
export async function peek(text, passphrase) {
  const { value, blobs } = await openBackup(text, passphrase);
  return { value, blobs };
}

/** Replaces everything, but only after the whole file was opened with the passphrase and `accept` took it. */
export async function restore(text, passphrase, accept) {
  const { key, value, lock, doc, photos } = await openBackup(text, passphrase);
  accept(value);
  const rev = crypto.randomUUID();
  await transact("readwrite", async s => {
    s.clear();
    s.put(lock, "lock");
    s.put({ ...doc, rev }, "doc");
    for (const [name, box] of photos) s.put(box, name);
  });
  return new Vault(key, rev, value);
}
