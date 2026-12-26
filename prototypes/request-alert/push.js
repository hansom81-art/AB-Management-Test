// Web Push without a library: Apps Script has HMAC-SHA-256 but no P-256 and no AES-GCM.
// RFC 8291 (message encryption), RFC 8188 (aes128gcm), RFC 8292 (VAPID). Bytes are arrays of 0-255.
// Built from text: the editor's parser refuses number literals that end in n.
const [I0, I1, I2, I3, I4, I8] = [0, 1, 2, 3, 4, 8].map(i => BigInt(i));
const P = BigInt("0xffffffff00000001000000000000000000000000ffffffffffffffffffffffff");
const N = BigInt("0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551");
const B = BigInt("0x5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604b");
const G = [BigInt("0x6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296"),
  BigInt("0x4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5")];
const mod = (a, m) => ((a % m) + m) % m;
function inverse(a, m) {
  let [x, y, u, v] = [mod(a, m), m, I1, I0];
  while (x > I1) { const q = y / x; [x, y, u, v] = [y - q * x, x, v - q * u, u]; }
  return mod(u, m);
}
// Points are Jacobian [X, Y, Z]; null is the point at infinity.
function doubled(p) {
  if (!p || !p[1]) return null;
  const [x, y, z] = p, yy = mod(y * y, P), s = mod(I4 * x * yy, P), zz = mod(z * z, P);
  const m = mod(I3 * (x - zz) * (x + zz), P), x3 = mod(m * m - I2 * s, P);
  return [x3, mod(m * (s - x3) - I8 * yy * yy, P), mod(I2 * y * z, P)];
}
function add(p, q) {
  if (!p) return q;
  if (!q) return p;
  const z1 = mod(p[2] * p[2], P), z2 = mod(q[2] * q[2], P);
  const u1 = mod(p[0] * z2, P), u2 = mod(q[0] * z1, P), s1 = mod(p[1] * z2 * q[2], P), s2 = mod(q[1] * z1 * p[2], P);
  if (u1 === u2) return s1 === s2 ? doubled(p) : null;
  const h = mod(u2 - u1, P), r = mod(s2 - s1, P), hh = mod(h * h, P), hhh = mod(h * hh, P), v = mod(u1 * hh, P);
  const x = mod(r * r - hhh - I2 * v, P);
  return [x, mod(r * (v - x) - s1 * hhh, P), mod(h * p[2] * q[2], P)];
}
function times(k, point) {
  let sum = null;
  for (const bit of k.toString(2)) { sum = doubled(sum); if (bit === "1") sum = add(sum, [...point, I1]); }
  const z = inverse(sum[2], P), zz = mod(z * z, P);
  return [mod(sum[0] * zz, P), mod(sum[1] * zz * z, P)];
}
const toInt = bytes => BigInt("0x" + bytes.map(b => b.toString(16).padStart(2, "0")).join(""));
const toBytes = n => n.toString(16).padStart(64, "0").match(/../g).map(h => parseInt(h, 16));
const ascii = text => [...text].map(c => c.charCodeAt(0));
const encodePoint = ([x, y]) => [4, ...toBytes(x), ...toBytes(y)];
function decodePoint(bytes) {
  if (bytes.length !== 65 || bytes[0] !== 4) throw new Error("알림 등록 정보가 올바르지 않습니다");
  const x = toInt(bytes.slice(1, 33)), y = toInt(bytes.slice(33));
  if (x >= P || y >= P || mod(y * y - x * x * x + I3 * x - B, P)) throw new Error("알림 등록 정보가 올바르지 않습니다");
  return [x, y];
}
const scalar = bytes => mod(toInt(bytes), N - I1) + I1;
const publicKey = secret => encodePoint(times(secret, G));

/** ES256 over a SHA-256 digest. */
function sign(secret, digest, random) {
  const e = toInt(digest);
  for (;;) {
    const k = scalar(random(32)), r = mod(times(k, G)[0], N), s = mod(inverse(k, N) * (e + r * secret), N);
    if (r && s) return [...toBytes(r), ...toBytes(s)];
  }
}

// AES-128, encryption only.
const SBOX = (() => {
  const box = [0x63];
  for (let p = 1, q = 1, i = 0; i < 255; i++) {
    p = (p ^ (p << 1) ^ (p & 128 ? 0x11b : 0)) & 255;
    q ^= q << 1; q ^= q << 2; q ^= q << 4; q &= 255; if (q & 128) q ^= 9;
    const turn = n => ((q << n) | (q >> (8 - n))) & 255;
    box[p] = q ^ turn(1) ^ turn(2) ^ turn(3) ^ turn(4) ^ 0x63;
  }
  return box;
})();
const twice = b => ((b << 1) ^ (b & 128 ? 0x1b : 0)) & 255;
function schedule(key) {
  const w = [...key];
  for (let i = 16, c = 1; i < 176; i += 4) {
    let t = w.slice(i - 4, i);
    if (i % 16 === 0) { t = [SBOX[t[1]] ^ c, SBOX[t[2]], SBOX[t[3]], SBOX[t[0]]]; c = twice(c); }
    t.forEach((b, j) => w.push(w[i - 16 + j] ^ b));
  }
  return w;
}
function block(w, input) {
  let s = input.map((b, i) => b ^ w[i]);
  for (let round = 1; round <= 10; round++) {
    s = s.map((_, i) => SBOX[s[(i + 4 * (i % 4)) % 16]]);
    if (round < 10) s = s.map((b, i) => {
      const c = i - (i % 4), next = s[c + ((i + 1) % 4)];
      return twice(b) ^ twice(next) ^ next ^ s[c + ((i + 2) % 4)] ^ s[c + ((i + 3) % 4)];
    });
    s = s.map((b, i) => b ^ w[round * 16 + i]);
  }
  return s;
}
function gcm(key, iv, plain) {
  const w = schedule(key), counter = n => [...iv, 0, 0, n >> 8, n & 255];
  const out = [];
  for (let i = 0, n = 2; i < plain.length; i += 16, n++) {
    const pad = block(w, counter(n));
    plain.slice(i, i + 16).forEach((b, j) => out.push(b ^ pad[j]));
  }
  const big = bytes => bytes.reduce((n, b) => (n << I8) | BigInt(b), I0), h = big(block(w, Array(16).fill(0)));
  const top = BigInt(0xe1) << BigInt(120);
  const multiply = x => {
    let z = I0, v = h;
    for (let i = BigInt(127); i >= I0; i--) { if ((x >> i) & I1) z ^= v; v = v & I1 ? (v >> I1) ^ top : v >> I1; }
    return z;
  };
  let y = I0;
  for (let i = 0; i < out.length; i += 16) y = multiply(y ^ big([...out.slice(i, i + 16), ...Array(16).fill(0)].slice(0, 16)));
  y = multiply(y ^ BigInt(out.length * 8));
  const tag = y.toString(16).padStart(32, "0").match(/../g).map(x => parseInt(x, 16)), pad = block(w, counter(1));
  return [...out, ...tag.map((b, i) => b ^ pad[i])];
}

/** The encrypted body for one device. */
function seal(plain, device, hmac, random) {
  const theirs = decodePoint(device.p256dh), secret = scalar(random(32)), mine = publicKey(secret), salt = random(16);
  const shared = toBytes(times(secret, theirs)[0]);
  const ikm = hmac(hmac(device.auth, shared), [...ascii("WebPush: info\0"), ...device.p256dh, ...mine, 1]);
  const prk = hmac(salt, ikm);
  const key = hmac(prk, [...ascii("Content-Encoding: aes128gcm\0"), 1]).slice(0, 16);
  const iv = hmac(prk, [...ascii("Content-Encoding: nonce\0"), 1]).slice(0, 12);
  return [...salt, 0, 0, 16, 0, 65, ...mine, ...gcm(key, iv, [...plain, 2])];
}
