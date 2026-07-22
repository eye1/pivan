---
task: T678
pr: pending
category: Fixed
release_note_required: true
---
- T678 — Remembered-workspace relaunches with startup readiness blockers now say Pivan is opening the saved workspace instead of presenting the flow as first-run setup.
  - Technical: keeps manual workspace choose/recheck/use controls hidden for valid persisted roots while strict readiness blockers remain visible and retryable.
  - Risk/Migration: none.
