---
task: T789
pr: pending
category: Fixed
release_note_required: true
---
- T789 — Kept transient Remote CI `kanban.json` contention from showing a non-actionable toolbar unavailable warning while preserving real Remote CI failure diagnostics.
  - Technical: retries the exact concurrent `kanban.json` overwrite observer error and suppresses event emission only when every bounded attempt hits that same transient condition.
  - Risk/Migration: none.
