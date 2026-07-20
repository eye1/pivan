---
task: T644
pr: pending
category: Changed
release_note_required: true
---
- T644 — Removed live `km-repo-tasks` workspace naming from Pivan setup, launch, readiness, docs, and packaged helper paths; `PIVAN_WORKSPACE_ROOT` and `pivan-workspace` are now the canonical workspace-root variable and default placeholder.
  - Risk/Migration: Operators using the old `KM_REPO_TASKS_ROOT` environment variable must switch to `PIVAN_WORKSPACE_ROOT` or select/create a workspace in the app.
