---
task: T656
pr: pending
category: Fixed
release_note_required: true
---
- T656 — Fixed relaunch startup so a remembered valid workspace selection is shown as selected instead of asking the operator to choose the folder again.
  - Technical: hydrates the setup wizard's selected workspace path and validation state from persisted setup state while preserving invalid workspace recovery.
  - Risk/Migration: none.
