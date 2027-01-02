"""The shared board and the whole ledger behind it as the staff see them (#402): the owner's own pages with the columns the gate gives, as files for an address that runs no script inside a page.
Every change is named here and must fit exactly once, so a change of the ledger that no longer fits stops the build instead of showing something else."""
import importlib.util
import pathlib
import re

LEDGER = pathlib.Path(__file__).resolve().parents[1] / "live-ledger"
HEAD = ("<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; frame-src 'self'; base-uri 'none'; form-action 'none'\">\n"
        '<link rel="stylesheet" href="board.css">\n<script type="module" src="board.js"></script>\n')
CHANGES = [
    # Nothing stays on the device.
    ("const store = { get(k, other)", "const store = { kept: {}, get(k, other) { return this.kept[k] ?? other; }, set(k, v) { this.kept[k] = v; } }, unused = { get(k, other)"),
    # The screen around it asks the server and keeps the sign-in.
    ("const SCRIPT = typeof google", "const SCRIPT = true, unusedRun = typeof google"),
    ("const call = name => new Promise(", 'const call = name => parent !== self && parent.staffBoard ? parent.staffBoard() : Promise.reject(Object.assign(new Error("직원 화면의 홈에서 열어 주세요"), { gone: 1 })), unusedCall = name => new Promise('),
    ("TOP = SCRIPT ?", "TOP = false ?"),
    ("  if (SCRIPT) return sayServer();", '  return say(`시트를 읽음 ${clock(checked)} · 보기 전용 · 열어 두면 근무시간 1분, 그 밖 5분마다 다시 읽습니다${data.odd.length ? ` · 열 이름이 달라 읽지 못한 탭: ${data.odd.join(", ")}` : ""}`, data.odd.length > 0);'),
    # What is not given is not said to be missing.
    ('  return `<dl>${[["접수일", r.date]', '  return `<dl>${[["접수일", r.date], ["부서", r.dept], ["분류", r.kind], ["처리 상태", r.status], ["접수 후", open(r) && days !== null && (days ? `${days}일째` : "오늘 접수")]].filter(([, v]) => v).map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join("")}</dl>`;\n  return `<dl>${[["접수일", r.date]'),
    ('if (SCRIPT) say("시트를 읽는 중입니다.");', '''say("시트를 읽는 중입니다.");
$("sheet").hidden = true;
$("q").placeholder = "예: 전구, 프린터"; $("q").labels[0].firstChild.textContent = "요청 내용·부서로 찾기 (전체 기간)";
$("foot").textContent = "관리자가 정한 범위의 날짜, 부서, 분류, 요청 내용, 처리 상태만 나옵니다. 신청자, 내선, 비고, 담당은 이 화면에 오지 않습니다. ‘처리 중’은 완료와 반려가 아닌 요청이고, 품목은 낱말로 정한 자동 분류라 틀릴 수 있습니다. 업무 내용은 이 기기에 저장하지 않습니다.";'''),
    ("[r.title, r.note, r.dept, r.who, r.goods]", "[r.title, r.dept, r.goods]"),  # who is only a number here
    ("@media(max-width:860px)", ":is(th,td):is(:nth-child(3),:nth-child(7)){display:none!important}\n@media(max-width:860px)"),
]


# The board that opens first (live-ledger/board.html). The staff have nobody's name, extension or remark, so no place for them is shown either.
FIRST = [
    ("const call = (name, ...args) => new Promise(", "self.staffBoard = () => parent !== self && parent.staffBoard ? parent.staffBoard() : Promise.reject(Object.assign(new Error(\"직원 화면의 홈에서 열어 주세요\"), { gone: 1 }));\nconst call = async () => ({ ...await self.staffBoard(), sync: { on: true } }), unusedCall = (name, ...args) => new Promise("),
    ("TOP = [...(location.ancestorOrigins ?? [])].pop()", "TOP = undefined"),
    ("<h1>지금 전화할 곳.</h1>", "<h1>지금 처리 중인 의뢰.</h1>"),
    ('<p class="who">${esc(r.who)}</p></div><div><span class="lab">내선번호</span>${(r.ext.match(/\\d{3,4}/g) ?? ["없음"]).map(line).join("")}</div></div>', "</div></div>"),
    ('${esc(md(r.date))} ${esc(r.who)}, ${esc(r.status)}</p></li>', '${esc(md(r.date))} ${esc(r.status)}</p></li>'),
    ('$("book").hidden = false;', ""),
    (" 해결 메모는 시트 비고에 적힌 말 그대로입니다.", " 신청자, 내선, 비고는 이 화면에 오지 않습니다."),
    ('  frame.srcdoc = LEDGER_PAGE.replace("<head>", "<head><script>var google = parent.google;</" + "script>");', '  frame.src = "ledger.html";'),
    ("@media(max-width:734px){", ".card:first-child,.face{min-height:0!important}\n@media(max-width:734px){"),
]


def fitted(text, changes):
    for before, after in changes:
        assert text.count(before) == 1, before
        text = text.replace(before, after)
    return text


def split(name, text, outside):
    """One page as three files. `outside`: how many lines ask another site for something, or speak to Claude. They go."""
    style, script = re.search(r"<style>\n(.*?)</style>", text, re.S), re.search(r"<script>\n(.*?)</script>\n", text, re.S)
    text = text.replace(script[0], "").replace(style[0], HEAD.replace("board.", f"{name}."))
    text, count = re.subn(r'<(?:link [^>]*fonts\.g|meta name="claude:)[^>]*>\n', "", text)
    assert count == outside, count
    return {f"{name}.html": text, f"{name}.css": style[1], f"{name}.js": script[1]}


def files():
    # By its path: several prototypes have a module named build.
    spec = importlib.util.spec_from_file_location("live_ledger_build", LEDGER / "build.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    first = fitted((LEDGER / "board.html").read_text(), [("/*CORE*/", module.source("core.js")), ("/*BOARD*/", module.source("board.js")), ("/*LEDGER*/", "")])
    return {**split("board", fitted(first, FIRST), 1), **split("ledger", fitted(module.join(), CHANGES), 3)}
