// Made by prototypes/work-journal/daily.py from the made-up conversation there. Do not edit or put real records here.
export default {
 "schema": 1,
 "synthetic": true,
 "people": [
  {
   "id": "j1",
   "name": "미상",
   "role": "member"
  },
  {
   "id": "j2",
   "name": "팀원 A",
   "role": "member"
  },
  {
   "id": "j3",
   "name": "본인",
   "role": "member"
  },
  {
   "id": "j4",
   "name": "팀원 B",
   "role": "member"
  },
  {
   "id": "j5",
   "name": "조치자 미상",
   "role": "member"
  }
 ],
 "work": [
  {
   "id": "20260304-1",
   "title": "3층 회의실 냉방기 소음",
   "state": "done",
   "owner": "j1",
   "share": "team",
   "summary": "위치: 3층 회의실. 장비: 냉방기. 증상: 덜컹거리는 소리 → 앞면 덮개가 한쪽으로 벌어져 있음. 조치: 덮개 나사를 다시 조임. 결과: 소리가 없어진 것을 확인함",
   "from": [
    "2026-03-04"
   ],
   "check": [],
   "due": null,
   "approved": {
    "by": "j2",
    "at": "2026-03-05T09:00:00Z"
   },
   "actions": [
    {
     "at": "2026-03-04",
     "by": "j3",
     "text": "덮개 나사를 다시 조임 · 소리가 없어진 것을 확인함"
    }
   ]
  },
  {
   "id": "20260304-5",
   "title": "급수펌프 점검",
   "state": "review",
   "owner": "j4",
   "share": "team",
   "summary": "장비: 급수펌프. 업체: 합성설비. 할 일: 점검",
   "from": [
    "2026-03-04",
    "2026-03-05"
   ],
   "check": [
    "예정일 상충"
   ],
   "due": {
    "date": "2026-03-09",
    "time": null
   },
   "approved": {
    "by": "j2",
    "at": "2026-03-05T09:00:00Z"
   },
   "actions": []
  },
  {
   "id": "20260304-8",
   "title": "복도 전등 교체",
   "state": "done",
   "owner": "j1",
   "share": "team",
   "summary": "위치: 복도. 장비: 전등. 조치: 교체",
   "from": [
    "2026-03-04",
    "2026-03-05"
   ],
   "check": [],
   "due": null,
   "approved": {
    "by": "j2",
    "at": "2026-03-05T09:00:00Z"
   },
   "actions": [
    {
     "at": "2026-03-05",
     "by": "j2",
     "text": "교체"
    }
   ]
  }
 ],
 "projects": [
  {
   "id": "20260304-7",
   "title": "비품 재고 알림 프로그램",
   "state": "review",
   "owner": "j1",
   "share": "team",
   "summary": "조치: 엑셀 읽는 부분까지 만듦",
   "from": [
    "2026-03-04"
   ],
   "check": [
    "예정일 미확정"
   ],
   "due": {
    "date": null,
    "time": null
   },
   "approved": {
    "by": "j2",
    "at": "2026-03-05T09:00:00Z"
   },
   "actions": [
    {
     "at": "2026-03-04",
     "by": "j5",
     "text": "엑셀 읽는 부분까지 만듦"
    }
   ]
  }
 ],
 "lab": [],
 "library": []
};
