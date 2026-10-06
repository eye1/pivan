---
task: T1216
pr: pending
category: Fixed
release_note_required: true
---

- T1216 — Resumable Kanban cards now offer Resume task instead of Start task, including blocked and unfinished successful runs. Pending submissions prevent duplicate continuation, and failures remain visible without opening Details.
  - Risk/Migration: none; existing saved-session eligibility and safety gates are unchanged.
