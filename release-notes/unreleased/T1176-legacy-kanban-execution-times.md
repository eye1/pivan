---
task: T1176
pr: pending
category: Fixed
release_note_required: true
---

- T1176 — Kanban Daily/Weekly analytics and task execution times now include valid stored timing from completed read-only schema2/3 records, including retained historical running claims.
  - Technical: Historical Done transitions take precedence over later trace bookkeeping, so evidence-backed completion dates may move to their correct buckets. Missing or invalid starts remain excluded.
  - Risk/Migration: No historical files are changed or made executable; existing ownership, Stop/Pause, display and write guards remain. A compatible app update is required; source merge alone does not update the installed app.
