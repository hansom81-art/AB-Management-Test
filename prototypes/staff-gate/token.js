// Who is asking: checks Google's ID token here, by its signature. Google's tokeninfo address is meant for debugging only.
const CERTS = "https://www.googleapis.com/oauth2/v3/certs";
const cache_ = () => CacheService.getScriptCache();
const unsigned_ = list => list.map(b => b & 255);
const decode_ = text => unsigned_(Utilities.base64DecodeWebSafe(text + "=".repeat((4 - (text.length % 4)) % 4)));
const web_ = data => Utilities.base64EncodeWebSafe(data).replace(/=+$/, "");
const sha_ = text => Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text, Utilities.Charset.UTF_8);
const hex_ = list => list.map(b => b.toString(16).padStart(2, "0")).join("");
const json_ = part => JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(part + "=".repeat((4 - (part.length % 4)) % 4))).getDataAsString("UTF-8"));
/** Backed by a secure generator, 122 bits each. */
const secret_ = () => web_(sha_(Utilities.getUuid() + Utilities.getUuid() + Utilities.getUuid()));

/** RSASSA-PKCS1-v1_5 with SHA-256, public exponent 65537. The whole padded block is compared, nothing in it is parsed. */
function signed_(text, signature, modulus) {
  const n = BigInt(`0x${hex_(modulus)}`), size = modulus.length, sig = BigInt(`0x${hex_(signature)}`);
  if (size < 256 || signature.length !== size || sig >= n) return false;
  let x = sig;
  for (let i = 0; i < 16; i++) x = (x * x) % n;
  x = (x * sig) % n;
  const tail = `3031300d060960864801650304020105000420${hex_(unsigned_(sha_(text)))}`;
  return x.toString(16).padStart(size * 2, "0") === `0001${"ff".repeat(size - 3 - tail.length / 2)}00${tail}`;
}
/** Google changes its keys now and then. An unknown key is asked for again, but at most once a minute: anyone can send a made-up one. */
function key_(kid) {
  const find = text => JSON.parse(text).keys.find(k => k.kid === kid && k.kty === "RSA" && k.e === "AQAB");
  const kept = cache_().get("certs"), found = kept && find(kept);
  if (found || (kept && cache_().get("certs.asked"))) return found;
  cache_().put("certs.asked", "1", 60);
  const answer = UrlFetchApp.fetch(CERTS, { muteHttpExceptions: true, followRedirects: false });
  if (answer.getResponseCode() !== 200) stop_("busy", "Google의 로그인 확인 서버가 잠시 답하지 않습니다. 잠시 뒤 다시 로그인해 주세요.");
  cache_().put("certs", answer.getContentText(), 21600);
  return find(answer.getContentText());
}
const mac_ = text => web_(Utilities.computeHmacSha256Signature(text, props_().getProperty("key")));
/** Handed out with the sign-in page and good for one sign-in within an hour. Nothing is stored until it is used. */
function nonce_() { const text = `${Date.now()}.${Utilities.getUuid()}`; return `${text}.${mac_(text)}`; }
function fresh_(nonce) {
  const [at, id, mac] = String(nonce).split(".");
  return Boolean(mac) && mac === mac_(`${at}.${id}`) && Date.now() - Number(at) < 3600e3 && !cache_().get(`n.${id}`);
}

/** The claims of a token that Google made for this app just now, or null. */
function verify_(token) {
  const clientId = props_().getProperty("clientId"), parts = String(token).split(".");
  if (!clientId) stop_("setup", "아직 준비되지 않았습니다. 관리자에게 알려 주세요.");
  if (parts.length !== 3) return null;
  let head, claims, signature;
  try { head = json_(parts[0]); claims = json_(parts[1]); signature = decode_(parts[2]); } catch (error) { return null; }
  if (!head || !claims || head.alg !== "RS256" || typeof head.kid !== "string") return null;
  const now = Date.now() / 1000;
  if (claims.aud !== clientId || !["https://accounts.google.com", "accounts.google.com"].includes(claims.iss) || !(claims.exp > now) || !(claims.iat < now + 300)
    || claims.email_verified !== true || typeof claims.sub !== "string" || !claims.sub || !claims.email || !fresh_(claims.nonce)) return null;
  const key = key_(head.kid);
  if (!key || !signed_(`${parts[0]}.${parts[1]}`, signature, decode_(key.n))) return null;
  // Only a first sieve: Google may empty the cache at any time. login_ keeps the used ones for certain, under the lock.
  cache_().put(`n.${claims.nonce.split(".")[1]}`, "1", 3700);
  return { used: `n.${claims.nonce.split(".")[1]}`, sub: claims.sub, email: String(claims.email).toLowerCase(), sure: /@gmail\.com$/i.test(claims.email) || Boolean(claims.hd) }; // sure: Google itself runs this mailbox
}
