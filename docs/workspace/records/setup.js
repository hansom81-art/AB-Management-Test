import { RECORDS, card } from "../systems.js";
import * as made from "./code.js";

const SHEET = "‘AB 개인 업무자료 (비공개)’ 시트의 ‘GPT 안내’ 탭";
const parts = { ...made, address: "https://script.new",
  project: `이 프로젝트의 채팅은 하루에 하나씩 쓰는 업무 채팅이야. 내가 업무에서 있었던 일, 기억할 것, 할 일, 일정을 말하면 평소처럼 답한 뒤, 내 Google Drive의 ${SHEET}을 읽고 17번 방법으로 새로 말한 업무만 저장하고 다시 읽어 확인해 줘. 개인적인 말만 있으면 저장하지 마. 내가 “업무 저장”이라고 하면 이 채팅에서 아직 저장하지 않은 업무를 모두 저장해. 저장했으면 “저장했습니다”와 건수, 달력에 넣을 일정, 확인이 필요한 것만 한두 줄로 말하고, 못 했으면 “저장 안 됨”과 이유를 말해.`,
  chat: `이 채팅은 업무자료를 모으는 곳이야. 내가 12/21처럼 날짜만 적으면 내 Google Drive의 ${SHEET}을 읽고 그대로 제목이 그 날짜인 업무 채팅 하나만 정리해 저장해 줘. 저장한 뒤 다시 읽어 확인하고, 확인하지 못한 범위도 알려 줘.`,
  daily: `매일 오전 7시(한국 시각)에 이 채팅에서 실행하는 예약 작업을 만들어 줘. 할 일: 내 Google Drive의 ${SHEET}을 읽고, 제목이 어제 날짜(예: 12/21)인 업무 채팅 하나만 정리해 ‘매일 예약’으로 저장하고 다시 읽어 확인해. 그 전 사흘의 채팅에 늦게 추가된 말이 있으면 그 날짜로도 다시 저장해. 저장한 내용, 달력에 넣을 일정, 남은 할 일, 확인이 필요한 것만 짧게 알려 줘. 검색이나 저장에 실패하면 성공이라고 하지 말고 무엇이 안 됐는지 알려 줘.` };
const said = document.getElementById("said");
document.getElementById("open").replaceWith(card(RECORDS));
document.getElementById("version").textContent = made.code.split("\n", 1)[0].replace(/^\/\/ /, "");
for (const button of document.querySelectorAll("[data-copy]")) button.addEventListener("click", async () => {
  try { await navigator.clipboard.writeText(parts[button.dataset.copy]); said.textContent = "복사했습니다."; } catch { said.textContent = "복사하지 못했습니다. PC의 Chrome에서 다시 눌러 주세요."; }
  button.after(said);
});
