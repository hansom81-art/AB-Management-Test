---
name: superpowers
description: "Repository copy of obra/superpowers 7.1.0 (debugging, TDD, planning, review, verification workflows). Use at the start of a development or debugging task when the superpowers:using-superpowers skill is not available. Do not use when it is."
---

# Superpowers (repository copy)

Sessions started by a GitHub event have been observed to lack the account plugin. This copy gives them the same skills.

1. If any `superpowers:<name>` skill is listed in this session, stop here and use the plugin instead. Never use both.
2. Otherwise read `skills/using-superpowers/SKILL.md` in this directory.
3. Wherever the text says to invoke `superpowers:<name>`, read `skills/<name>/SKILL.md` in this directory and follow it. The Skill tool does not know those names. Relative paths in a skill are relative to that skill's own directory.

## Repository rules take precedence

`.claude/rules/` and the task's own instructions override these skills, as `using-superpowers` itself says.

- No one is watching an automatically started session. Where a skill waits for a design approval or a menu choice (`brainstorming`, `finishing-a-development-branch`), use the approval the issue already gives, choose a reversible default, record it in the result, and continue.
- That never replaces the approvals in `problem-solving.md` section 6. Merge only as that section says, not through a skill's merge option.
- Load only the skills the task needs. A lookup or a small document edit needs none.

## Left out on purpose

- `diagnosing-superpowers`: reads session transcripts and prepares issues for an outside repository.
- The `brainstorming` visual companion: runs a local web server and can load an outside image. Stay in text.

Source, pinned commit and update steps: `docs/superpowers.md`.
