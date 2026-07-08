---
task: T524
pr: pending
category: Changed
release_note_required: true
---
- T524 — Pivan now proactively cleans only audit-classified safe stale task-scoped dev process groups after workspace startup/scheduled cleanup, with rate limiting, opt-out controls, and concise diagnostics when cleanup occurs or needs review.
  - Technical: invokes the generic RepoHub workspace dev-process audit script in `--apply --safe-only --json` mode after workspace root resolution.
  - Risk/Migration: automatic cleanup is conservative; set `PIVAN_DISABLE_STALE_DEV_PROCESS_CLEANUP=1` or localStorage `repohub-gui.disable-stale-dev-process-cleanup=true` to opt out.
