// Made-up examples only. This file is public: never put team, hospital, patient or personal research content here.
// Shape: docs/workspace.md. Times are UTC. `today` fixes the example's own today, so the examples never go stale.
export default {
  schema: 2,
  synthetic: true,
  today: "2026-12-26",
  people: [
    { id: "p1", name: "팀원 A", role: "admin" },
    { id: "p2", name: "팀원 B", role: "member" },
  ],
  requests: [
    { id: "r1", title: "회의실 환경 개선", from: "가상 부서 1", at: "2026-12-16T01:00:00Z", by: "p1", share: "team", summary: "어두운 전등과 낡은 의자를 바꿔 달라는 요청입니다." },
    { id: "r2", title: "안내 표지 위치 변경", from: "가상 부서 2", at: "2026-12-24T06:00:00Z", by: "p2", share: "team", summary: "입구에서 잘 보이는 곳으로 옮겨 달라는 요청입니다." },
  ],
  cases: [
    { id: "w1", title: "공용 세면대 수도꼭지 고장", kind: "repair", place: "1층 공용 세면대", origin: "own", request: null, owner: "p1", share: "team",
      actions: [
        { id: "w1-1", at: "2026-12-21T00:20:00Z", by: "p1", stage: "found", text: "수도꼭지를 잠가도 물이 떨어지는 것을 발견함",
          evidence: [{ kind: "photo", share: "team", text: "수도꼭지 끝에 물방울이 맺혀 있음" }] },
        { id: "w1-2", at: "2026-12-21T02:00:00Z", by: "p2", stage: "checked", text: "고무 패킹이 닳은 것으로 보여 직접 고칠 수 있다고 판단함" },
        { id: "w1-3", at: "2026-12-22T05:00:00Z", by: "p2", stage: "acted", text: "패킹을 교체했으나 물이 계속 떨어짐",
          evidence: [{ kind: "voice", share: "team", text: "패킹을 갈았는데도 물이 샌다고 말함" }] },
        { id: "w1-4", at: "2026-12-23T01:30:00Z", by: "p1", stage: "doing", text: "업체 한 곳에 문의해 견적을 받고 방문 날짜를 정함",
          next: { date: "2026-12-29", text: "업체 방문 수리" } },
      ],
      vendors: [
        { name: "합성설비 (지어낸 업체)", phone: "000-0000-0000", source: "업체 공식 안내 (지어낸 출처)", checked: "2026-12-22" },
        { name: "예시수도 (지어낸 업체)", phone: "000-0000-0001", source: null, checked: null },
      ],
      advice: [{ by: "GPT", at: "2026-12-23T02:00:00Z", text: "방문 전에 세면대 아래 밸브가 잠기는지 확인하기" }] },
    { id: "w2", title: "회의실 전등 교체", kind: "repair", place: "2층 회의실", origin: "request", request: "r1", owner: "p2", share: "team",
      actions: [
        { id: "w2-1", at: "2026-12-16T01:10:00Z", by: "p1", stage: "found", text: "전등 두 개가 어둡다는 요청을 받음" },
        { id: "w2-2", at: "2026-12-17T04:00:00Z", by: "p2", stage: "acted", text: "전등 두 개를 새것으로 교체함" },
        { id: "w2-3", at: "2026-12-18T00:30:00Z", by: "p1", stage: "verify", text: "저녁에 켜서 밝기를 확인함" },
        { id: "w2-4", at: "2026-12-18T01:00:00Z", by: "p1", stage: "done", text: "요청한 부서의 확인을 받고 마침" },
      ] },
    { id: "w3", title: "회의실 의자 구매", kind: "purchase", place: "2층 회의실", origin: "request", request: "r1", owner: "p1", share: "team",
      actions: [
        { id: "w3-1", at: "2026-12-16T01:10:00Z", by: "p1", stage: "found", text: "의자 네 개가 낡았다는 요청을 받음" },
        { id: "w3-2", at: "2026-12-18T06:00:00Z", by: "p1", stage: "checked", text: "두 제품의 가격과 크기를 비교함" },
        { id: "w3-3", at: "2026-12-22T01:00:00Z", by: "p1", stage: "hold", owner: "p2", text: "다음 달 예산이 정해질 때까지 보류하고 담당을 넘김",
          next: { date: null, text: "예산 확인 뒤 주문" } },
      ] },
    { id: "w4", title: "비품 신청 양식 개선", kind: "general", place: null, origin: "own", request: null, owner: "p2", share: "team",
      actions: [
        { id: "w4-1", at: "2026-12-15T02:00:00Z", by: "p2", stage: "found", text: "신청서에서 자주 빠지는 항목을 찾음" },
        { id: "w4-2", at: "2026-12-22", by: "p2", stage: "acted", text: "입력 항목을 12개에서 8개로 줄임",
          next: { date: "2026-12-24", text: "새 양식 확인" } },
        { id: "w4-3", at: "2026-12-23T03:00:00Z", by: "p2", fixes: "w4-2", set: { text: "입력 항목을 12개에서 7개로 줄임" } },
      ] },
    { id: "w5", title: "월간 일정표 배포", kind: "general", place: null, origin: "own", request: null, owner: "p1", share: "team",
      actions: [
        { id: "w5-1", at: "2026-12-14T07:00:00Z", by: "p1", stage: "doing", text: "다음 달 공용 일정을 모음" },
        { id: "w5-2", at: "2026-12-18T07:00:00Z", by: "p1", stage: "done", text: "일정표를 확정하고 배포함",
          next: { date: "2027-01-18", text: "2월 일정 모으기" } },
      ] },
    { id: "j1", title: "비품 재고 알림 프로그램", kind: "dev", place: null, origin: "own", request: null, owner: "p1", share: "team",
      actions: [
        { id: "j1-1", at: "2026-12-10T01:00:00Z", by: "p1", stage: "checked", text: "필요한 기능 세 가지를 정함" },
        { id: "j1-2", at: "2026-12-19T06:20:00Z", by: "p1", stage: "doing", text: "첫 시험판을 만들어 불편한 점을 모음",
          next: { date: "2026-12-30", text: "고친 시험판 확인" } },
      ] },
    { id: "j2", title: "보고서 양식 자동 채우기", kind: "dev", place: null, origin: "own", request: null, owner: "p2", share: "team",
      actions: [{ id: "j2-1", at: "2026-12-11T02:00:00Z", by: "p2", stage: "plan", text: "반복해서 적는 항목을 자동으로 채우는 방법을 검토하기로 함", next: { date: null, text: "방법 검토" } }] },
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

/** The shared schedule's made-up records, as the sheet would hold them (docs/shared-schedule.md). */
const row = (n, title, kind, start, end, who, more = {}) => ({ id: `demo-op-${n}`, event: `demo-plan-${n}`, act: "add", at: "2026-12-18T01:00:00Z", by: "팀원 A", via: "app", base: "", title, kind, start, end, who, state: "plan", ...more });
export const schedule = [
  row(1, "소방 시설 점검", "check", "2026-12-08", "2026-12-08", "팀원 B", { state: "done", place: "본관 (가상)" }),
  row(2, "월간 업무 회의", "meeting", "2026-12-15 10:00", "2026-12-15 11:00", "팀원 A", { state: "done", place: "2층 회의실" }),
  row(3, "연말 행사 준비", "event", "2026-12-23", "2026-12-28", "팀원 B", { state: "doing", text: "물품 목록을 만들고 배치도를 그립니다." }),
  row(4, "연차", "leave", "2026-12-31", "2026-12-31", "팀원 A", { via: "voice" }),
  row(5, "비품 업체 미팅", "meeting", "2026-12-29 14:00", "2026-12-29 15:00", "팀원 A", { place: "1층 상담실", via: "text" }),
  row(6, "세면대 업체 방문 수리", "work", "2026-12-29 10:00", "2026-12-29 11:30", "팀원 A", { link: "w1", place: "1층 공용 세면대" }),
  row(7, "안내문 교체", "work", "2026-12-24", "2026-12-24", "팀원 B"),
  row(8, "외부 교육", "other", "2026-12-22 13:00", "2026-12-22 17:00", "팀원 B", { state: "off" }),
  row(9, "정기 점검 협의", "check", "2027-01-06 09:30", "2027-01-06 10:30", "팀원 B"),
  { ...row(5, "비품 업체 미팅", "meeting", "2026-12-29 15:00", "2026-12-29 16:00", "팀원 A", { place: "1층 상담실" }), id: "demo-op-10", act: "edit", base: "1", at: "2026-12-21T05:00:00Z" },
];

/** Records as a daily journal would send them: progress, a correction, a repeat, an unclear one, a new case. */
export const incoming = [
  { id: "n1", title: "비품 신청 양식 개선", share: "team", at: "2026-12-26T01:00:00Z", by: "p1", stage: "verify", closes: "w4-2", text: "새 양식으로 한 번 신청해 보고 빠진 항목이 없음을 확인함" },
  { id: "n2", op: "fix", target: "w1-4", share: "team", at: "2026-12-26T01:10:00Z", by: "p1", set: { next: { date: "2026-12-30", text: "업체 방문 수리" } } },
  { id: "w1-3", title: "공용 세면대 수도꼭지 고장", at: "2026-12-22T05:00:00Z", by: "p2", stage: "acted", text: "패킹을 교체했으나 물이 계속 떨어짐" },
  { id: "n4", title: "세면대 물 샘", kind: "repair", place: "1층 공용 세면대", at: "2026-12-26T01:20:00Z", by: "p2", stage: "found", text: "세면대에서 물이 샌다고 들음" },
  { id: "n5", title: "안내 표지 옮기기", origin: "request", request: "r2", share: "team", owner: "p2", at: "2026-12-26T01:30:00Z", by: "p2", stage: "checked", text: "옮길 자리 두 곳을 살펴봄",
    next: { date: "2026-12-28", text: "자리 정하기" } },
];
