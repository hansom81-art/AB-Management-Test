"""The guide that every request to the user must carry. See docs/action-guide.md.

docs/dashboard/guide-data.js applies the same rules when it reads a record; tests/action_guides.json keeps both in step.
"""
import json
import re

DEVICES = {
    "laptop": "💻 노트북에서만 가능",
    "phone": "📱 휴대폰에서만 가능",
    "phone-first": "📱 휴대폰 가능 (노트북도 가능)",
    "any": "💻📱 둘 다 가능",
    "both": "💻 노트북 + 📱 휴대폰 모두 필요",
}
LINKS = re.compile(r"https://(github\.com/hansom81-art/AB-Management-Test/|hansom81-art\.github\.io/AB-Management-Test/|"
                   r"(claude\.ai|chatgpt\.com|script\.google\.com|drive\.google\.com|aistudio\.google\.com|ai\.meta\.com)/)\S*")
TEXTS = {"device_why": 200, "result": 1500, "good": 300, "done": 300, "checked": 300}
ITEM, COPY, TOTAL = 300, 3000, 12000
# What a guide must never contain: values of secrets, mail addresses, telephone and resident numbers.
SECRET = re.compile(r"(?:비밀번호|암호|토큰|password|token|api[ _-]?key)\s*[:=]\s*[^\s<]|\b(?:gh[pousr]_|github_pat_|sk-|AIza|xox[bp]-)[\w-]{8,}"
                    r"|[\w.+-]+@[\w-]+(?:\.[\w-]+)+|(?<![0-9A-Za-z])(?:\d{6}[- ]?[1-8]\d{6}|01\d[- ]?\d{3,4}[- ]?\d{4})(?![0-9A-Za-z])", re.I)
NEEDS_COPY = re.compile("명령(?! 창)|붙여")


def text(value, limit):
    return isinstance(value, str) and 0 < len(value.strip()) and len(value) <= limit


def fault(guide, action=""):
    """What is wrong with the guide, or None."""
    if not isinstance(guide, dict):
        return "안내가 없음"
    if guide.get("device") not in DEVICES:
        return f"device는 {', '.join(DEVICES)} 중 하나 (확인하지 못했으면 요청하지 않음)"
    for name, limit in TEXTS.items():
        if not text(guide.get(name), limit):
            return f"{name}: {limit}자 이내의 글이 필요"
    prepare, steps, trouble = (guide.get(n) for n in ("prepare", "steps", "trouble"))
    if not isinstance(prepare, list) or not 0 < len(prepare) <= 8 or not all(text(p, ITEM) for p in prepare):
        return "prepare: 준비물 1~8개"
    if not isinstance(steps, list) or not 0 < len(steps) <= 15:
        return "steps: 단계 1~15개"
    for n, step in enumerate(steps, 1):
        if not isinstance(step, dict) or not text(step.get("do"), ITEM) or not text(step.get("where"), ITEM):
            return f"steps {n}: do(행동 하나)와 where(화면과 버튼의 위치)가 필요"
        if "link" in step and not (isinstance(step["link"], str) and LINKS.fullmatch(step["link"])):
            return f"steps {n}: link는 허용된 주소만"
        copies = step.get("copy", [])
        if not isinstance(copies, list) or not all(
                isinstance(c, dict) and text(c.get("name"), 40) and text(c.get("text"), COPY) for c in copies):
            return f"steps {n}: copy는 name과 text의 목록"
        if NEEDS_COPY.search(step["do"]) and not (copies or step.get("same")):
            return f"steps {n}: 명령이나 붙여 넣을 글의 정확한 내용(copy)이 필요. 이미 복사한 것이면 same에 그 단계를 적음"
        if "same" in step and not text(step["same"], ITEM):
            return f"steps {n}: same은 글이어야 함"
    if NEEDS_COPY.search(action or "") and not any(s.get("copy") for s in steps):
        return "조치에 명령이나 붙여 넣기가 있는데 복사할 내용(copy)이 없음"
    if not any(s.get("copy") or s.get("link") for s in steps):
        return "steps: 접속 주소(link)나 복사할 내용(copy)이 하나는 필요"
    if not isinstance(trouble, list) or not 0 < len(trouble) <= 10 or not all(
            isinstance(t, dict) and text(t.get("see"), ITEM) and text(t.get("fix"), ITEM) for t in trouble):
        return "trouble: 오류별 see(보이는 것)와 fix(할 일) 1~10개"
    whole = json.dumps(guide, ensure_ascii=False)
    if len(whole) > TOTAL:
        return f"전체 {TOTAL}자 이내"
    if SECRET.search(whole):
        return "비밀값이나 개인정보로 보이는 글이 있음"
    return None
