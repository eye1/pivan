---
task: T258
pr: pending
category: Fixed
release_note_required: true
---
- T258 — Kept the Kanban board focused after Start task and Resume task run actions by no longer forcing the task detail rail open or retargeting an already-open rail.
  - Technical: Start/Resume success handlers now preserve existing detail state while leaving Pi session selection in the Kanban dispatcher thunks unchanged.
  - Risk/Migration: none.
