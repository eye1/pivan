---
task: T750
pr: pending
category: Fixed
release_note_required: true
---
- T750 — Fixed guided Create task Cockpit assignment for recent safe workspace-variable helper command shapes, including the T749-era `set -e` and `$workspace`/`$epic` stub publication forms.
  - Technical: expands only validated workspace and epic shell variables that resolve to the selected workspace before accepting pushed `create-task-stub --json` evidence.
  - Risk/Migration: none.
