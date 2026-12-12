---
task: T2108
category: Fixed
release_note_required: true
---

- T2108 — Nested Bash commands launched from an AI session keep explicit workspace, repository, worktree and task settings, including variables the caller unset. Each new Bash tool call still gets the current session context.
