---
task: T0203
pr: pending
category: Fixed
release_note_required: true
---

- T0203 — Newly created task scratch is owner-private by default, avoiding permission refusals from privacy-sensitive consumers.
  - Risk/Migration: Existing scratch and parent permissions remain unchanged. Existing non-private scratch still needs separately authorized preparation; installed callers need a compatible app/runtime update.
