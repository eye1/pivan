---
task: T641
pr: pending
category: Changed
release_note_required: true
---
- T641 — Cleaned Pivan task indexes and root checklist navigation so task rows have one checklist link and root task headers no longer show stale `vN plan`/`vN trace` labels.
  - Technical: Updates harness sync/audit/repair behavior, checklist validation, and Kanban Done row-sync identity handling for root task-state layouts.
  - Risk/Migration: Existing workspace INDEX rows and root checklist headers are mechanically repaired; no operator action required.
