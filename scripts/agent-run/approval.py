"""Finds changes to the rules that say what needs the user's approval. See docs/auto-merge.md."""
import re
import subprocess

# The parts that decide it. `None` is the text before the first heading.
POLICY = {
    ".claude/rules/problem-solving.md": ("6. 승인과 재사용",),
    ".claude/skills/proactive-collaboration/SKILL.md": ("사용자만 할 수 있는 일",),
    "docs/collaboration.md": ("사용자에게 요청하는 경우",),
    "docs/auto-merge.md": (None, "병합 조건 (모두 충족)", "사용자 승인이 필요한 파일", "병합 금지 문구"),
}
# Read by every session, so a sentence about approval matters wherever it stands in them.
ALWAYS_READ = re.compile(r"\.claude/(rules/.+|skills/proactive-collaboration/SKILL)\.md|(.+/)?(AGENTS|GEMINI|CLAUDE)\.md")
WORDS = re.compile("승인|병합|approv|merge", re.I)


def section(text, title):
    """The text under a heading up to the next one of the same or a higher level. None when it is gone."""
    found, level, fence = [] if title is None else None, 9, False
    for line in text.splitlines():
        fence ^= line.startswith("```")
        head = None if fence else re.match(r"(#+) (.+?)\s*$", line)
        if head and title is None and len(head[1]) > 1:
            break
        if head and found is not None and title is not None and len(head[1]) <= level:
            break
        if head and head[2] == title:
            found, level = [], len(head[1])
        elif found is not None:
            found.append(line)
    return found


def compare(names, base, cwd=None, head="HEAD"):
    """(held, review): files whose approval rules differ, and files that only say something new about approval.

    The second list is for a person or Claude to read: "approvals stay as they are" lands there too.
    """
    def show(ref, name):
        done = subprocess.run(["git", "show", f"{ref}:{name}"], cwd=cwd, capture_output=True, text=True)
        if done.returncode and not re.search("does not exist|exists on disk", done.stderr):
            raise subprocess.CalledProcessError(done.returncode, done.args, stderr=done.stderr)
        return "" if done.returncode else done.stdout

    def said(text):
        return sorted(line for line in text.splitlines() if WORDS.search(line))

    held, review = [], []
    for name in sorted(n for n in names if n in POLICY or ALWAYS_READ.fullmatch(n)):
        old, new = show(base, name), show(head, name)
        if any(section(old, title) != section(new, title) for title in POLICY.get(name, ())):
            held.append(name)
        elif ALWAYS_READ.fullmatch(name) and said(old) != said(new):
            review.append(name)
    return held, review
