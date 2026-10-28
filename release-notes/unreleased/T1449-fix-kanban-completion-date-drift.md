---
task: T1449
pr: pending
category: Fixed
release_note_required: true
---

- T1449 — Keep Kanban completion buckets and execution times stable after cleanup or other maintenance.
  - Technical: Preserve valid Done-transition precedence and accept only affirmative lifecycle evidence for historical trace fallback. Unsupported completion history remains undated; missing or invalid starts remain duration exclusions.
  - Risk/Migration: Read-only correction; no historical task rewrite or start backfill. Some previously inferred completion dates become unknown. Board age and independent retention policy are unchanged. Requires a compatible app update for adoption.
