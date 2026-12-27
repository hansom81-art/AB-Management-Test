// Is an app really installable right now, and what does this browser know about it? Shared by the install page and NEXUS.
// Everything is read from the deployed files of this same site. Nothing is sent anywhere.
const VERSION = /\d{8}-[0-9a-f]{8}/, NOTES = "ab-installed", SEEN = "ab-app-seen";
const SHOWN = ["standalone", "fullscreen", "minimal-ui"];

/** Width and height that a PNG states about itself, or null when it is no PNG. */
export function size(bytes) {
  if (bytes.byteLength < 24) return null;
  const view = new DataView(bytes);
  return view.getUint32(0) === 0x89504e47 ? `${view.getUint32(16)}x${view.getUint32(20)}` : null;
}
/** Reads the page, the manifest, the service worker and the icons. `ok` only when every one of them fits. */
export async function inspect(p, { base = new URL("../", import.meta.url).href, get = fetch, secure = self.isSecureContext } = {}) {
  const home = new URL(p.path, base).href;
  const read = async (name, what, cache = "no-store") => {
    const answer = await get(new URL(name, home).href, { cache, signal: AbortSignal.timeout(20e3) }).catch(() => null);
    if (!answer) throw new Error(`${what}에 연결하지 못함`);
    if (!answer.ok) throw new Error(`${what} 없음 (HTTP ${answer.status})`);
    return answer;
  };
  let icon = null;
  try {
    if (!secure) throw new Error("HTTPS 주소가 아님");
    const [page, manifest, worker] = await Promise.all([read("./", "앱 화면").then(a => a.text()),
      read("manifest.webmanifest", "설치 정보").then(a => a.json()).catch(e => { throw e instanceof SyntaxError ? new Error("설치 정보를 읽을 수 없음") : e; }),
      read("sw.js", "서비스 워커").then(a => a.text())]);
    const version = VERSION.exec(page)?.[0];
    if (!version || !worker.includes(version)) throw new Error("앱 화면과 서비스 워커의 버전이 다름. 배포 중일 수 있음");
    const start = new URL(manifest.start_url ?? "", home).href, scope = new URL(manifest.scope ?? "./", home).href;
    if (!SHOWN.includes(manifest.display) || !(manifest.name || manifest.short_name) || !start.startsWith(scope) || !home.startsWith(scope)) throw new Error("설치 정보가 부족함");
    const icons = (manifest.icons ?? []).filter(i => (i.purpose ?? "any").split(" ").includes("any"));
    await Promise.all(["192x192", "512x512"].map(async sizes => {
      const found = icons.find(i => i.sizes === sizes);
      if (!found || size(await (await read(found.src, "아이콘", "no-cache")).arrayBuffer()) !== sizes) throw new Error(`${sizes} 아이콘이 없거나 크기가 다름`);
      if (sizes === "192x192") icon = new URL(found.src, home).href; // the small one, whichever answers first
    }));
    return { ok: true, version, icon, why: null };
  } catch (error) { return { ok: false, version: null, icon, why: error.message }; }
}

// A web page cannot ask whether another app is installed. This browser only remembers what it saw itself.
const read = name => { try { return JSON.parse(localStorage.getItem(name)) ?? {}; } catch { return {}; } };
const save = (name, all) => { try { localStorage.setItem(name, JSON.stringify(all)); } catch { /* shown as unknown */ } };
export const installedAt = id => Number(read(NOTES)[id]) || null;
export const noteInstalled = (id, at = Date.now()) => save(NOTES, { ...read(NOTES), [id]: at });
/** The browser offers an installation only for an app that is not installed. */
export const noteAbsent = id => { const { [id]: gone, ...rest } = read(NOTES); if (gone) save(NOTES, rest); };
/** Which apps the user has already seen in the list of new ones. */
export const wasSeen = id => Boolean(read(SEEN)[id]);
export const noteSeen = ids => save(SEEN, { ...read(SEEN), ...Object.fromEntries(ids.map(id => [id, 1])) });
