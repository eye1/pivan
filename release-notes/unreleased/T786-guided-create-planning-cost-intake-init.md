---
task: T786
pr: pending
category: Fixed
release_note_required: true
---
- T786 — Kept newly guided-created planning-cost-only tasks in the Intake lane until implementation actually starts.
  - Technical: missing guided Create planning-cost `kanban.json` files now initialize with Intake/Ready metadata while preserving existing Kanban lane metadata and dispatcher session cost behavior.
  - Risk/Migration: future-only source fix; existing task files are not backfilled.
