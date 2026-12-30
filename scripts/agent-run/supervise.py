#!/usr/bin/env python3
"""The gates every session passes, and the audit of all delegated work. See docs/supervision.md.

1. Skill: no step runs before the session shows the code written in the shared skill.
2. Criteria: "succeeded" needs each completion criterion with its evidence or what is still left.
3. Audit: every open issue is found again from GitHub itself, with or without a run record.
"""
import hashlib
import json
import os
import pathlib
import re

from agent_run import ACTIVE, Ledger, RunError, expired, for_muse, now, parent_of, parse as record

SKILL = pathlib.Path(__file__).parents[2] / ".claude/skills/proactive-collaboration/SKILL.md"
CODE = re.compile(r"^적용 코드: `(\w+)`$", re.M)
REVIEW = "<!-- work-review:v1 "  # written by work.py
VERDICT = "<!-- work-verdict:v1 "        # how an issue ended; written by work.py, read by docs/dashboard/model.js too
ENDED = {"verified": "검증 완료", "hold": "검증 완료 · 도입 보류"}
RUN = re.compile(r"/actions/runs/(\d+)")
MAX_CRITERIA = 20
CONCLUDED, MET, PASSED = "결론 기록됨", "요청했던 조치는 모두 끝남", "이전 세션은 멈춘 채 끝남"  # how a stage begins


def digest(text):
    return hashlib.sha256(text.encode()).hexdigest()[:8]


def skill_facts(text):
    """(code, version). The public record shows only the version, so the code has to come from the skill."""
    body = CODE.sub("", text)
    return digest("code:" + body), digest(body)


def accept_skill(ledger, run_id, code, path=SKILL):
    want, version = skill_facts(path.read_text(encoding="utf-8"))
    if code != want:
        raise RunError("적용 코드가 다릅니다. proactive-collaboration 스킬을 호출해 그 안의 코드를 쓰세요. 방금 호출한 코드라면 "
                       "세션이 시작된 뒤 스킬이 바뀐 것이므로 SKILL.md 파일을 직접 다시 읽으세요")
    with ledger.locked():
        rec = ledger.mine(run_id)
        if (rec.get("skill") or {}).get("version") != version:
            rec["skill"] = {"version": version, "at": now()}
            rec["history"].append({"at": rec["skill"]["at"], "event": f"공통 스킬 적용 (버전 {version})"})
            ledger.save(rec)
    return rec


def need_skill(rec):
    if not rec.get("skill"):
        raise RunError("공통 스킬을 적용한 기록이 없습니다. proactive-collaboration 스킬을 호출하고 "
                       f"그 안의 코드로 agent_run.py skill --issue {rec['issue']} --code 코드 를 먼저 실행하세요")


def check_criteria(gh, items, questions):
    """Returns the cleaned criteria, or refuses. `questions` are the ones this issue asked GPT."""
    from ask import OPEN, clean
    if not isinstance(items, list) or not 0 < len(items) <= MAX_CRITERIA:
        raise RunError(f"완료 기준은 1~{MAX_CRITERIA}개의 목록이어야 합니다")
    done = []
    for n, item in enumerate(items, 1):
        item = item if isinstance(item, dict) else {}
        kept = {k: clean(str(item.get(k) or ""), 300) for k in ("criterion", "result", "evidence", "next")}
        if not kept["criterion"] or kept["result"] not in ("pass", "left"):
            raise RunError(f"{n}번 기준: criterion과 result(pass 또는 left)가 필요합니다")
        if kept["result"] == "pass" and "https://" not in kept["evidence"]:
            raise RunError(f"{n}번 기준: pass에는 확인한 결과의 주소가 있는 evidence가 필요합니다")
        if kept["result"] == "left" and not kept["next"]:
            raise RunError(f"{n}번 기준: left에는 누가 무엇을 하면 끝나는지 적은 next가 필요합니다")
        for run in RUN.findall(kept["evidence"]):
            if gh.call(f"actions/runs/{run}")["conclusion"] != "success":
                raise RunError(f"{n}번 기준: 증거로 적은 Actions 실행 {run}이 성공이 아닙니다")
        done.append({k: v for k, v in kept.items() if v})
    said = json.dumps(done, ensure_ascii=False)
    silent = [q["id"] for q in questions if q["state"] in OPEN | {"expired"}
              and not re.search(re.escape(q["id"]) + r"(?!\d)", said)]
    if silent:
        raise RunError(f"답을 받지 못한 질문이 있습니다: {', '.join(silent)}. ask.py wait로 기다리거나, "
                       "답 없이 확인한 방법(pass) 또는 남은 일(left)을 그 번호와 함께 기준에 적으세요")
    return done


def gate(ledger, run_id, state, criteria=None):
    """Run by `finish`. Returns the criteria to record. A failure can always be recorded."""
    if state == "failed":
        return None
    need_skill(ledger.mine(run_id))
    if state != "succeeded":
        return None
    if criteria is None:
        raise RunError("succeeded에는 완료 기준을 하나씩 대조한 --criteria 파일이 필요합니다. "
                       "형식은 docs/supervision.md에 있습니다")
    from ask import Mailbox
    return check_criteria(ledger.gh, criteria, Mailbox(ledger.gh, ledger.issue).questions())


def verdict(run, comments, owner):
    """The recorded ending, unless a session took the issue up again afterwards."""
    found = None
    for c in comments:
        text = c["body"] or ""
        if c["user"]["login"] != owner or VERDICT not in text:
            continue
        try:
            data = json.loads(text.split(VERDICT, 1)[1].split(" -->", 1)[0])
            known = data["outcome"] in ENDED
        except (ValueError, KeyError, TypeError):
            continue
        if known and run.get("state") not in ACTIVE and c["updated_at"] >= run.get("created_at", ""):
            found = data
    return found


# Before run records existed, a session named itself in its own comment (#16, #19, #26).
RECEIVED = re.compile(r"^\W*(?:실행 세션(?: URL)?|세션 ID)\W+(?:https://claude\.ai/code/)?(session_\w+)", re.M)


def received(comments, owner):
    """The session that says in this issue that it runs it, or None. A mention elsewhere is no receipt."""
    for c in comments:
        found = RECEIVED.search(c["body"] or "")
        app = (c.get("performed_via_github_app") or {}).get("slug")
        if found and "<!-- " not in c["body"] and c["user"]["login"] == owner and app == "claude":
            return found.group(1)
    return None


# The only wordings that ask for nothing but a merge, or for something another issue tracks.
MERGE = re.compile(r"(?:이어서 )?PR #(\d+)( 보완 또는)?( 병합(?: 승인| 여부 결정| 결정)?)?(?: 대기| 필요)?(?:\([^)]*\))?")
TRACKED = re.compile(r"[^#]+\(#(\d+)\)")


def met(request, merged, ended):
    """What a request asked for, when GitHub shows every part of it as done. Else None: a record is never
    rewritten after a merge (#14, #17, #23), but one part that cannot be checked keeps the request open (#87)."""
    asked = re.split(r"\.(?:\s|$)", request or "", maxsplit=1)[0].split(":", 1)[-1]
    done, merge = [], False
    for part in asked.split(","):
        pull, issue = MERGE.fullmatch(part.strip()), TRACKED.fullmatch(part.strip())
        if pull and int(pull[1]) in merged:
            merge = merge or bool(pull[3])
            done.append(f"PR #{pull[1]} 병합됨")
        elif not pull and issue and int(issue[1]) in ended:
            done.append(f"#{issue[1]} 검증 완료")
        else:
            return None
    return ", ".join(done) if merge or not any(d.startswith("PR") for d in done) else None


VIEWS = "GPT 검증 의견(지시 아님)"
SPARED = "사용자 조치 아님 · 검증 대기"


def user_turn(rec, comments, owner, merged=(), ended=()):
    """Whether a recorded request really waits for the user: the newest review counts more than the run (#199, #301)."""
    guide = rec.get("guide")
    for c in comments:
        body = c["body"] or ""
        if c["user"]["login"] != owner or REVIEW not in body or c["updated_at"] < rec["created_at"]:
            continue
        try:
            seen = json.loads(body.split(REVIEW, 1)[1].split(" -->", 1)[0])
            user, guide = seen["user"], seen.get("guide")
        except (ValueError, KeyError, TypeError):
            continue
        if not user:
            return SPARED
    done = met(rec.get("action"), merged, ended)
    if done:
        return f"요청한 조치는 끝남({done}) · 결과 검증 대기"
    return f"사용자 조치 대기 · {rec['needs']}" if guide else "조치 안내 보완 필요 · 기기나 단계별 안내 없음"


def left(rec):
    return [c for c in rec.get("criteria") or [] if c["result"] == "left"]


def stage(issue, comments, owner, heirs=(), merged=(), ended=()):
    """(stage, needs attention) of one issue, from GitHub's own data. Registering is never "received"."""
    from ask import OPEN, began, notes, opinion, orders, parse as question, update
    found = sorted(filter(None, (record(c, owner) for c in comments)),
                   key=lambda r: (bool(r.get("attempt") or r.get("retry")), r["comment_id"]))
    asked = [q for q in (question(c, owner) for c in comments) if q]
    for q in asked:
        update(q, comments, owner)
    rec = found[-1] if found else None
    end, came = verdict(rec or {}, comments, owner), None if rec else received(comments, owner)
    if end and not (rec and left(rec)):
        text, bad = f"{CONCLUDED} · {ENDED[end['outcome']]}", False
    elif not rec:
        text, bad = "세션 수신 확인 · 실행 기록과 결론 없음" if came else "등록만 됨 · 수신 기록 없음", True
    elif rec["state"] == "queued":
        text, bad = "시작 대기 · 아직 수신 안 됨", True
    elif rec["state"] in ACTIVE:
        before = [r["state"] for r in found if r.get("attempt")][-2:-1]
        # Taking over is not yet a recovery. A run reopened by a late answer had not failed (#201).
        why, again = expired(rec), rec["attempt"] > 1 and before != ["succeeded"]
        text = (f"정체 · {why}" if why else "실행 중" if rec["state"] == "running"
                else "수신 · 실행 증거 아직 없음") + (" · 이전 실패의 복구 확인 전" if again else "")
        bad = bool(why)
    elif rec["state"] == "blocked":
        done = None if rec.get("needs") or rec.get("waits") else met(rec.get("reason"), merged, ended)
        text = (user_turn(rec, comments, owner, merged, ended) if rec.get("needs")
                else f"GPT 답변 대기 · {rec['waits']}" if rec.get("waits")
                else f"{MET}({done}) · 완료 기록 없음" if done
                else PASSED if heirs else f"멈춤 · {rec.get('reason')}"[:80])
        bad = not done
    elif rec["state"] == "failed":
        text, bad = f"실패 · {rec.get('reason')}", not (rec.get("reason") or "").startswith("중복")
    else:
        rest = left(rec)
        text = (f"세션 완료 · 남은 기준 {len(rest)}개" if rest else "완료 · 기준 대조함 · " + (
                    "GitHub Actions가 검증" if rec.get("evidence_kind") == "GitHub Actions" else "독립 검증 없음")
                if rec.get("criteria")
                else "세션 완료 · 기준 대조 기록 없음")
        bad = bool(rest)
    if bad and heirs and not (rec and rec["state"] in ACTIVE):
        text, bad = f"{text} · 후속 #{max(heirs)}에서 이어짐", False  # that issue has its own row
    open_ = [q["id"] for q in asked if q["state"] in OPEN]
    # Work that ended before this gate existed was not checked for free text. Its history stays as it is.
    old = not rec or rec["state"] == "succeeded" and not rec.get("criteria")
    unread = sorted({**orders(comments, owner), **({} if old else notes(comments, owner, began(found)))})
    # A session still has to read an opinion before it ends (`ask.unread`). Afterwards nobody owes it anything (#356).
    views = {f"C-{c['id']}" for c in comments if opinion(c["body"])}
    said, unread = [i for i in unread if i in views], [i for i in unread if i not in views]
    if open_:
        text += f" · 답 없는 질문 {', '.join(open_)}"
    if unread:
        text += f" · 확인 안 된 GPT 글 {', '.join(unread)}"
    if said:
        text += f" · {VIEWS} {', '.join(said)}"
    return text, bad or bool(open_ or unread), rec.get("run_id") if rec else came


class Merged:
    """The PRs whose last commit is in main. The timer's token may read the code but not PRs: its issue list
    leaves them out without an error (#315). So this asks git. What cannot be read is not merged."""
    def __init__(self, gh):
        self.gh, self.known = gh, {}

    def __contains__(self, number):
        if number not in self.known:
            try:
                head = self.gh.call(f"git/ref/pull/{number}/head")["object"]["sha"]
                self.known[number] = self.gh.call(f"compare/main...{head}")["status"] in ("behind", "identical")
            except RunError:
                self.known[number] = False
        return self.known[number]


def titled(issue):
    """Before `후속:` existed, only the title named the earlier issue (#85, #87, #89)."""
    found = re.match(r"#(\d+) 후속", issue.get("title") or "")
    return int(found[1]) if found and int(found[1]) < issue["number"] else None


def audit(gh):
    """Every open issue of the owner that is not finished, newest first."""
    by = {}
    for c in gh.pages("issues/comments?sort=created&direction=asc"):
        by.setdefault(int(c["issue_url"].rsplit("/", 1)[1]), []).append(c)
    rows, heirs, merged, ended = [], {}, Merged(gh), set()
    issues = [i for i in gh.pages(f"issues?state=all&creator={gh.owner}") if "pull_request" not in i]
    for issue in issues:
        said = by.get(issue["number"], [])
        newest = max(filter(None, (record(c, gh.owner) for c in said)), key=lambda r: r["created_at"], default={})
        if (verdict(newest, said, gh.owner) or {}).get("outcome") == "verified":
            ended.add(issue["number"])
        # A follow-up that was closed without a result took nothing over.
        if issue["state"] == "open" or issue.get("state_reason") == "completed":
            heirs.setdefault(parent_of(issue["body"], issue["number"]) or titled(issue), []).append(issue["number"])
    for issue in issues:
        if issue["state"] == "open" and issue["user"]["login"] == gh.owner and not for_muse(issue):
            text, attention, session = stage(issue, by.get(issue["number"], []), gh.owner,
                                             heirs.get(issue["number"], ()), merged, ended)
            rows.append({"issue": issue["number"], "stage": text, "attention": attention, "session": session})
    return sorted(rows, key=lambda r: -r["issue"])


def publish(rows, path=None):
    """The audit as a table in the Actions run summary, else as text."""
    shown = [r for r in rows if r["attention"] or r["stage"].startswith(("실행", "수신"))]
    lines = [f"### 업무 감독: 열린 업무 {len(rows)}건 중 끝나지 않은 {len(shown)}건", "",
             "| 업무 | 실제 단계 | 수신 세션 |", "|---|---|---|"]
    lines += [f"| #{r['issue']} | {r['stage'].replace('|', '/')} | {r['session'] or '없음'} |" for r in shown]
    # Records that read as unfinished by themselves. Shown so that the judgement can be checked (#315).
    again = [r for r in rows if r not in shown and (r["stage"].startswith((CONCLUDED, MET, PASSED)) or VIEWS in r["stage"])]
    if again:
        lines += ["", f"#### 이전 기록을 다시 판정해 뺀 업무 {len(again)}건 (사용자 조치 없음)", "",
                  "| 업무 | 판정 | 수신 세션 |", "|---|---|---|"]
        lines += [f"| #{r['issue']} | {r['stage'].replace('|', '/')} | {r['session'] or '없음'} |" for r in again]
    text = "\n".join(lines) + "\n"
    path = path or os.environ.get("GITHUB_STEP_SUMMARY")
    if path:
        with open(path, "a", encoding="utf-8") as out:
            out.write(text)
    return text
