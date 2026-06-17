---
task: T275
pr: 137
category: Changed
release_note_required: true
---
- T275 / PR #137 — Added a confirmation-style RepoHub questionnaire convention so final Pi clarification confirmations can be completed with a Confirm button or a typed change request instead of manual CLI confirmation text.
  - Technical: reuses `type: "repohub-questionnaire"` with `style: "confirmation"`, sends the canonical confirmation line on Confirm, sends typed comments as normal Pi input, and updates guided Create task final-ticket prompt guidance to use the convention.
  - Risk/Migration: none.
