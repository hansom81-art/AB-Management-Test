// Fills in the links and the code for one owner (#402). This page can send nothing; the address is kept after # and on this device, the account and the client nowhere.
import { code as alerts } from "../alert/code.js";
import * as made from "./code.js";
import { here } from "./origin.js";

const $ = id => document.getElementById(id), said = $("said"), KEY = "ab-workspace.staff-org";
const kept = { get() { try { return localStorage.getItem(KEY) ?? ""; } catch { return ""; } }, set(v) { try { localStorage.setItem(KEY, v); } catch { /* typed again next time */ } } };
/** What GitHub allows as a name, in the letters of an address. A whole address is taken as well. */
const named = text => (/^(?:https:\/\/(?:github\.com\/)?)?([a-z\d](?:[a-z\d]|-(?=[a-z\d])){0,38})(?:\.github\.io)?\/?$/.exec(text.trim().toLowerCase()) ?? [])[1] ?? "";
/**
 * The owner's ledger shows itself only inside the addresses it knows. The screen's own address stands in no public file, so it is put in here, wherever the code asks:
 * the pages stand in the code as text, so their quotation marks have backslashes. Null when the code no longer asks in this way: then nothing is offered.
 */
function within(home) {
  const asks = /INSIDE = TOP === HOME;/g, tells = /(postMessage\(\{ ledger: \\+"shown\\+" \}, )HOME\)/g, n = (alerts.match(asks) ?? []).length;
  return n && n === (alerts.match(tells) ?? []).length ? alerts.replace(asks, `INSIDE = [HOME, '${home}'].includes(TOP);`).replace(tells, "$1TOP)") : null;
}
let parts = {};
$("version").textContent = made.code.split("\n", 1)[0].replace(/^\/\/ /, "");

function fill() {
  const typed = $("org").value, org = named(typed), home = org && `https://${org}.github.io`, good = here(home, home), owner = $("owner").value.trim().toLowerCase(), clientId = $("client").value.trim();
  const repo = `${org}/${org}.github.io`, missing = [!good && "조직 이름", !/^[\w-]+\.apps\.googleusercontent\.com$/.test(clientId) && "클라이언트 ID", !/^[^\s@"']+@[^\s@"']+\.[^\s@"']+$/.test(owner) && "본인 Google 계정"].filter(Boolean);
  $("address").textContent = good ? `직원 화면의 주소: ${home}` : !typed.trim() ? "" : org ? "지금 쓰는 계정의 공용 주소입니다. 새로 만든 조직의 이름을 적어 주세요." : "조직 이름은 영문 소문자, 숫자, 하이픈(-)만 됩니다.";
  const links = { repo: `https://github.com/new?${new URLSearchParams({ owner: org, name: `${org}.github.io`, visibility: "public" })}`, pages: `https://github.com/${repo}/settings/pages`, runs: `https://github.com/${repo}/actions`, check: `${home}/staff/`,
    file: `https://github.com/${repo}/new/main?${new URLSearchParams({ filename: ".github/workflows/site.yml", value: made.site })}` };
  for (const a of document.querySelectorAll("[data-link]")) { if (good) { a.href = links[a.dataset.link]; a.removeAttribute("aria-disabled"); } else { a.removeAttribute("href"); a.setAttribute("aria-disabled", "true"); } }
  parts = { ...(good ? { repo: `${org}.github.io`, origin: home, site: made.site, here: `${location.origin}${location.pathname}#org=${org}`, ...(within(home) ? { ledger: within(home) } : {}) } : {}), manifest: made.manifest,
    ...(missing.length ? {} : { code: made.code.replace("const GIVEN = {};", () => `const GIVEN = ${JSON.stringify({ home, owner, clientId })};`) }) };
  $("missing").textContent = missing.length ? `위에서 아직 적지 않은 것: ${missing.join(", ")}. 모두 적으면 ‘코드 복사’가 켜집니다.` : "";
  for (const button of document.querySelectorAll("[data-copy]")) button.disabled = !(button.dataset.copy in parts);
  if (good) { kept.set(org); history.replaceState(null, "", `#org=${org}`); }
}
$("org").value = named(new URLSearchParams(location.hash.slice(1)).get("org") ?? "") || named(kept.get());
for (const id of ["org", "owner", "client"]) $(id).addEventListener("input", fill);
for (const button of document.querySelectorAll("[data-copy]")) button.addEventListener("click", async () => {
  try { await navigator.clipboard.writeText(parts[button.dataset.copy]); said.textContent = "복사했습니다."; } catch { said.textContent = "복사하지 못했습니다. PC의 Chrome에서 다시 눌러 주세요."; }
  button.after(said);
});
fill();
