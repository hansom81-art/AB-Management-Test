// Made-up collections of made-up days (#281), in the shape that GPT writes to the private sheet. Never put real records here.
const reach = (more = {}) => ({ chats: "ok", web: "ok", files: "none", voice: "none", full: "no", ...more });
const row = (id, day, how, at, body) => ({ id, day, how, at, body: JSON.stringify({ synthetic: true, ...(body.result === "fail" || how === "call" ? {} : { room: { title: `${Number(day.slice(5, 7))}/${Number(day.slice(8))}`, ref: `demo-room-${day}`, began: day, count: 1, only: true } }), ...body }) });

export default [
  row("demo-1219-a", "2026-12-19", "daily", "2026-12-19T22:00:00Z", { result: "none", summary: "", scope: reach(), excluded: { personal: 4, sensitive: 0 }, items: [] }),
  row("demo-1221-a", "2026-12-21", "daily", "2026-12-21T22:00:00Z", { result: "part", summary: "공용 세면대 수도꼭지의 물샘을 확인했다.", scope: reach({ chats: "part", files: "no" }), excluded: { personal: 3, sensitive: 0 }, items: [
    { type: "talk", title: "공용 세면대 수도꼭지 물샘", topic: "시설", text: "물이 계속 떨어진다는 말을 듣고 원인을 물어봄.", state: "doing", sure: "yes", from: "12/21 오전 가상 대화 ‘세면대’", due: "" },
    { type: "action", title: "수도꼭지 패킹 교체", topic: "시설", text: "패킹을 바꿨는데 끝났는지는 분명히 말하지 않음.", state: "done", sure: "no", from: "12/21 오후 가상 대화 ‘세면대’", due: "" }] }),
  row("demo-1221-b", "2026-12-21", "manual", "2026-12-22T01:10:00Z", { result: "ok", summary: "공용 세면대 수도꼭지의 물샘을 확인하고 패킹을 교체했다. 업체 방문을 잡기로 했다.", scope: reach(), excluded: { personal: 5, sensitive: 1 }, items: [
    { type: "talk", title: "공용 세면대 수도꼭지 물샘", topic: "시설", text: "물이 계속 떨어진다는 말을 듣고 원인을 물어봄.", state: "doing", sure: "yes", from: "12/21 오전 가상 대화 ‘세면대’", due: "" },
    { type: "search", title: "수도꼭지 패킹 규격", topic: "시설", text: "일반적으로 쓰는 패킹의 크기와 교체 순서를 찾아봄.", state: "info", sure: "yes", from: "12/21 가상 검색 ‘패킹 규격’", due: "" },
    { type: "action", title: "수도꼭지 패킹 교체", topic: "시설", text: "패킹을 교체했지만 물이 조금 떨어짐.", state: "doing", sure: "yes", from: "12/21 오후 가상 대화 ‘세면대’", due: "" },
    { type: "next", title: "수리 업체 방문", topic: "시설", text: "업체에 방문을 요청하기로 함.", state: "plan", sure: "yes", from: "12/21 오후 가상 대화 ‘세면대’", ref: "demo-1221-7", due: "2026-12-29", time: "14:00", end: "15:00", place: "1층 가상 화장실", who: "팀원 A" },
    { type: "todo", title: "수리 비용 확인", topic: "시설", text: "업체가 오기 전에 비용을 알아보라고 지시함.", state: "plan", sure: "yes", from: "12/21 오후 가상 음성 입력", ref: "demo-1221-7", due: "" },
    { type: "memo", title: "잠금 밸브 위치", topic: "시설", text: "물을 잠그는 밸브는 세면대 아래 왼쪽에 있음.", state: "info", sure: "yes", from: "12/21 오전 가상 음성 입력", due: "" }] }),
  row("demo-1221-c", "2026-12-21", "call", "2026-12-21T23:00:00Z", { result: "ok", summary: "", scope: { calls: "ok" }, excluded: { personal: 2, sensitive: 0, unsure: 1 }, items: [
    { type: "talk", title: "가상 설비업체 통화", topic: "시설", text: "방문할 때 가져올 부품을 정함.", state: "info", sure: "yes", from: "통화 15:20 지어낸 업체", ref: "demo-call-1", due: "" }] }),
  row("demo-1222-a", "2026-12-22", "daily", "2026-12-22T22:00:00Z", { result: "ok", summary: "월간 일정표 양식을 고치고 배포했다.", scope: reach(), excluded: { personal: 2, sensitive: 0 }, items: [
    { type: "action", title: "월간 일정표 배포", topic: "문서", text: "팀에서 쓰는 양식을 고쳐 배포함.", state: "done", sure: "yes", from: "12/22 가상 대화 ‘일정표’", due: "" },
    { type: "search", title: "표 인쇄 여백 맞추기", topic: "문서", text: "한 장에 인쇄되게 하는 설정을 찾아봄.", state: "info", sure: "yes", from: "12/22 가상 검색 ‘인쇄 여백’", due: "" },
    { type: "next", title: "수리 업체 방문", topic: "시설", text: "업체 사정으로 하루 미룸.", state: "plan", sure: "yes", from: "12/22 가상 대화 ‘세면대’", due: "2026-12-30", time: "10:00", end: "11:00", was: "2026-12-29" }] }),
  row("demo-1223-a", "2026-12-23", "daily", "2026-12-23T22:00:00Z", { result: "fail", summary: "", scope: {}, excluded: {}, items: [] }),
  row("demo-1224-a", "2026-12-24", "daily", "2026-12-24T22:00:00Z", { result: "part", summary: "비품 재고 알림을 시험했다.", scope: reach({ files: "no", voice: "no" }), excluded: { personal: 6, sensitive: 0 }, items: [
    { type: "talk", title: "비품 재고 알림 시험", topic: "프로그램", text: "재고가 적을 때 알리는 화면을 시험함.", state: "doing", sure: "yes", from: "12/24 가상 대화 ‘재고 알림’", due: "" },
    { type: "next", title: "비품 담당과 기준 수량 정하기", topic: "프로그램", text: "언제 할지는 정하지 않음.", state: "plan", sure: "no", from: "12/24 가상 대화 ‘재고 알림’", due: "" }] }),
  row("demo-1225-a", "2026-12-25", "daily", "2026-12-25T22:00:00Z", { result: "none", summary: "", scope: reach({ web: "none" }), excluded: { personal: 7, sensitive: 0 }, items: [] }),
];
