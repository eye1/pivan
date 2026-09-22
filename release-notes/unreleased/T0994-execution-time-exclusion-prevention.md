---
task: T0994
pr: pending
category: Fixed
release_note_required: true
---

- T0994 — Preserve truthful execution-time history when tasks reopen, and reject incompatible repository absence values in new phase-helper updates.
  - Technical: Finalization records each new lifecycle's completion; legacy rework cannot masquerade as an original start. Existing canonical starts and launch recovery guards remain intact.
  - Risk/Migration: No automatic backfill. Historical start, completion and sentinel corrections require a separately approved manifest and compatible installed readers; unresolved and no-Kanban tasks remain excluded.
