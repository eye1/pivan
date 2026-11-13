---
task: T1749
pr: pending
category: Removed
release_note_required: true
---

- T1749 — Removed eleven dormant repository helper scripts and their stale references; shipped `pivan-harness` commands are unchanged.
  - Technical: Tests and fixtures now call the canonical runtime owners (`kanban-transition`, `smoke-evidence`, the internal worktree helper). The CI path classifier and retention process matcher no longer name the removed wrappers, and the obsolete Knip entries are gone.
  - Risk/Migration: none; contributors who called `scripts/task_worktree.sh`, `scripts/kanban_session_transition.py` or `scripts/pr_smoke_assets.sh` use `pivan-harness` or the runtime helpers instead.
