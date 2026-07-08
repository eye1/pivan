---
task: T521
pr: pending
category: Fixed
release_note_required: true
---
- T521 — Fixed Pi Session `/name` so it persists the actual Pi session display name and only updates the visible session label after Pi accepts the rename.
  - Technical: Rename failures now surface an error instead of leaving the Pivan tab label out of sync with Pi session metadata.
  - Risk/Migration: none.
