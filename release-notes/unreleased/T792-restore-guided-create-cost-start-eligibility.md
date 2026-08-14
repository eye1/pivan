---
task: T792
pr: pending
category: Fixed
release_note_required: true
---
- T792 — Restored Kanban Start task eligibility for guided-created tasks after planning-cost metadata is written.
  - Technical: Missing planning-cost `kanban.json` files now initialize with dispatcher-managed Intake/Ready metadata without scheduler run evidence.
  - Risk/Migration: Existing active, terminal, blocked, operator-gated, and scheduler-owned task metadata keeps its current lane and run state.
