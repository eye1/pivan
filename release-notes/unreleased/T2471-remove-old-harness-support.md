---
task: T2471
category: Removed
release_note_required: true
---

- T2471 — `pivan-harness` no longer carries retired commands or support for old workspace layouts.
  - Technical: retired command stubs now give the ordinary unknown-command error; removed `repos/_worktrees`, `artifacts/tools`, the task-local `tmp/` exception, scratch `screenshots/`, old INDEX rows, branch-health schema 1 and ignored smoke-evidence options.
  - Risk/Migration: none for current workspaces.
