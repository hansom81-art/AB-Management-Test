import { PLAN, card, handed } from "../systems.js";
import * as made from "./code.js";

const parts = { ...made, address: "https://script.new" };
const said = document.getElementById("said");
const given = handed(location.hash);
if (given !== null) history.replaceState(null, "", location.pathname); // the address does not stay in the address bar
document.getElementById("open").replaceWith(card(PLAN, undefined, given));
document.getElementById("version").textContent = parts.code.split("\n", 1)[0].replace(/^\/\/ /, "");
for (const button of document.querySelectorAll("[data-copy]")) button.addEventListener("click", async () => {
  try { await navigator.clipboard.writeText(parts[button.dataset.copy]); said.textContent = "복사했습니다."; } catch { said.textContent = "복사하지 못했습니다. PC의 Chrome에서 다시 눌러 주세요."; }
  button.after(said);
});
