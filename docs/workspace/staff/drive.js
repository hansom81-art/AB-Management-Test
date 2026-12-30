// The person's own journal, in one file of their own Google Drive. It never passes the shared server or the administrator's account,
// so an administrator cannot open it, not even in the sheet behind this app (docs/staff-login.md).
// Permission asked: drive.file, which reaches only files this app made for this person.
const API = "https://www.googleapis.com", NAME = "AB WORKSPACE 내 업무일지.json", MARK = "ab-workspace-journal";
export const SCOPE = "https://www.googleapis.com/auth/drive.file";

/** ask(): a new access token for the signed-in account. The token stays in memory and goes when the page or the account does. */
export function journal({ email, token }) {
  let file = null;
  async function call(path, options = {}) {
    const answer = await fetch(API + path, { ...options, headers: { Authorization: `Bearer ${token}`, ...options.headers }, cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer" });
    if (answer.status === 401) throw Object.assign(new Error("Google Drive 허용 시간이 지났습니다. ‘내 일지 열기’를 다시 눌러 주세요."), { again: true });
    if (!answer.ok) throw new Error(`Google Drive가 답하지 않았습니다(${answer.status}). 잠시 뒤 다시 해 주세요.`);
    return answer.json();
  }
  async function read() {
    // The account chosen in Google's window can be another one than the one signed in here.
    const { user } = await call("/drive/v3/about?fields=user(emailAddress)");
    if (String(user?.emailAddress).toLowerCase() !== email) throw Object.assign(new Error("로그인한 계정과 다른 Google 계정을 골랐습니다. 같은 계정으로 다시 열어 주세요."), { again: true });
    const q = encodeURIComponent(`appProperties has { key='kind' and value='${MARK}' } and trashed = false`);
    file = (await call(`/drive/v3/files?q=${q}&orderBy=createdTime&fields=files(id)&pageSize=1`)).files[0]?.id ?? null;
    if (!file) return [];
    const kept = await call(`/drive/v3/files/${file}?alt=media`);
    if (kept?.v !== 1 || !Array.isArray(kept.entries)) throw new Error("일지 파일의 형식이 다릅니다. 덮어쓰지 않았습니다.");
    return kept.entries;
  }
  /** Reads the file again first, so that what another device wrote meanwhile stays. ok only after reading it back. */
  async function write(entry) {
    const others = (await read()).filter(e => e.id !== entry.id), body = JSON.stringify({ v: 1, entries: [...others, entry] });
    if (!file) file = (await call("/drive/v3/files?fields=id", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: NAME, mimeType: "application/json", appProperties: { kind: MARK } }) })).id;
    await call(`/upload/drive/v3/files/${file}?uploadType=media&fields=id`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body });
    const after = await read();
    if (JSON.stringify(after.find(e => e.id === entry.id)) !== JSON.stringify(entry)) throw new Error("저장되었는지 확인하지 못했습니다. 다시 눌러 주세요.");
    return after;
  }
  return { read, write };
}
