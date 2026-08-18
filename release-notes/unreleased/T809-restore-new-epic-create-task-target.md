---
task: T809
pr: pending
category: Fixed
release_note_required: true
---
- T809 — Restored New AI Session → Create task so New epic is selectable from the Epic picker and starts AI clarification without requiring an upfront epic name.
  - Technical: New-epic guided prompts now mark the proposed epic name as unavailable/to be clarified when the dialog does not collect one.
  - Risk/Migration: none.
