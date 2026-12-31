import * as made from "./code.js";
import { HOME, SHARED } from "./origin.js";

const parts = { ...made, origin: HOME }, said = document.getElementById("said"), open = HOME !== "" && HOME !== SHARED;
document.getElementById("version").textContent = parts.code.split("\n", 1)[0].replace(/^\/\/ /, "");
document.getElementById("closed").hidden = open;
for (const button of document.querySelectorAll("[data-copy]")) {
  button.disabled = !open; // nothing to install before the address is approved
  button.addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(parts[button.dataset.copy]); said.textContent = "복사했습니다."; } catch { said.textContent = "복사하지 못했습니다. PC의 Chrome에서 다시 눌러 주세요."; }
    button.after(said);
  });
}
