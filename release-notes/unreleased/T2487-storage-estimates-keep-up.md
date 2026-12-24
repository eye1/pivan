---
task: T2487
category: Fixed
release_note_required: true
---

- T2487 — Storage estimates keep up on busy days. Scheduler distinguishes ordinary waiting from persistent problems. Measurements survive workspace-wide accounting limits, and Storage diagnostics shows how close each count is to its limit.
  - Risk/Migration: Storage estimates rebuild once after the update; no files are removed.
