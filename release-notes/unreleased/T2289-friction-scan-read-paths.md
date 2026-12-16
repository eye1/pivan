---
task: T2289
category: Fixed
release_note_required: true
---

- T2289 — `pivan-harness pi-session-friction-scan` now lists each source file once in its top reads. Skills are no longer merged into one `SKILL.md` row, and worktree and scratch copies of a file count toward the same entry.
  - Technical: `normalize_read_path` replaces the basename fallback; keys are `skills/<skill>/<path>`, `<repo>:<path>`, workspace-relative, `~/…` or absolute.
  - Risk/Migration: none; output schema and CLI options are unchanged.
