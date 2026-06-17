---
task: T280
pr: pending
category: Fixed
release_note_required: true
---
- T280 — Preserved guided Create task draft summaries in Pi activity messages that also include the confirmation questionnaire, so operators can review the draft while still using the Confirm/comment controls.
  - Technical: keeps raw `repohub-questionnaire` protocol JSON hidden and renders only the protocol block as the existing questionnaire widget.
  - Risk/Migration: none.
