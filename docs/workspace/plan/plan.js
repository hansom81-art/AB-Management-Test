import { PLAN, card } from "../systems.js";
import * as made from "./code.js";

const parts = { ...made, address: "https://script.new" };
const said = document.getElementById("said");
document.getElementById("open").replaceWith(card(PLAN));
document.getElementById("version").textContent = parts.code.split("\n", 1)[0].replace(/^\/\/ /, "");
for (const button of document.querySelectorAll("[data-copy]")) button.addEventListener("click", async () => {
  try { await navigator.clipboard.writeText(parts[button.dataset.copy]); said.textContent = "복사했습니다."; } catch { said.textContent = "복사하지 못했습니다. PC의 Chrome에서 다시 눌러 주세요."; }
  button.after(said);
});
