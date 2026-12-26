// Made-up examples only. This file is public: never put team, hospital, patient or personal research content here.
// Shape (docs/workspace.md): every record names who may see it, and every action who did it and when (UTC).
export default {
  schema: 1,
  synthetic: true,
  people: [
    { id: "p1", name: "팀원 A", role: "admin" },
    { id: "p2", name: "팀원 B", role: "member" },
  ],
  work: [
    { id: "w1", title: "회의실 예약 방법 정리", state: "doing", owner: "p1", share: "team", summary: "부서마다 다른 예약 방법을 한 가지로 맞춥니다.",
      actions: [
        { at: "2026-12-21T01:00:00Z", by: "p1", text: "현재 예약 방법 세 가지를 조사함" },
        { at: "2026-12-23T05:30:00Z", by: "p2", text: "공용 달력 방식의 초안을 작성함" },
      ] },
    { id: "w2", title: "비품 신청 양식 개선", state: "review", owner: "p2", share: "team", summary: "자주 빠지는 항목을 줄인 새 양식을 확인합니다.",
      actions: [{ at: "2026-12-22T02:10:00Z", by: "p2", text: "입력 항목을 12개에서 7개로 줄인 양식을 공유함" }] },
    { id: "w3", title: "월간 일정표 배포", state: "done", owner: "p1", share: "team", summary: "다음 달 공용 일정표를 나눕니다.",
      actions: [{ at: "2026-12-18T07:00:00Z", by: "p1", text: "일정표를 확정하고 배포함" }] },
  ],
  projects: [
    { id: "j1", title: "비품 재고 알림 프로그램", state: "doing", owner: "p1", share: "team", summary: "재고가 적어지면 알려 주는 작은 프로그램입니다.",
      actions: [
        { at: "2026-12-10T01:00:00Z", by: "p1", text: "필요한 기능 세 가지를 정함" },
        { at: "2026-12-19T06:20:00Z", by: "p1", text: "첫 시험판을 만들어 불편한 점을 모음" },
      ] },
    { id: "j2", title: "보고서 양식 자동 채우기", state: "plan", owner: "p2", share: "team", summary: "반복해서 적는 항목을 자동으로 채우는 방법을 검토합니다.", actions: [] },
  ],
  lab: [
    { id: "a1", title: "회의 메모를 할 일 목록으로 바꾸기", owner: "p2", share: "team", approved: { by: "p2", at: "2026-12-20T03:00:00Z" },
      summary: "가상의 회의 메모를 AI에 넣어 할 일, 담당, 기한으로 나눈 사례입니다. 결과는 사람이 원문과 대조했습니다." },
  ],
  library: [
    { id: "d1", title: "비품 신청 안내", kind: "매뉴얼", owner: "p1", share: "team", updated: "2026-12-15T00:00:00Z",
      summary: "신청서 작성, 담당자 확인, 수령의 세 단계로 진행합니다." },
    { id: "d2", title: "파일 이름 짓는 법", kind: "업무 지식", owner: "p2", share: "team", updated: "2026-12-12T00:00:00Z",
      summary: "날짜, 업무 이름, 판 번호 순서로 적으면 나중에 찾기 쉽습니다." },
  ],
};
