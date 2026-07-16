---
task: T594
pr: pending
category: Added
release_note_required: true
---
- T594 — Added a Kanban task-age filter that defaults the board to recent created tasks while keeping a Show all option for older or undated cards.
  - Technical: reads explicit created-date task metadata when present and treats absent or invalid dates as old for bounded filters.
  - Risk/Migration: older saved Kanban filter preferences safely migrate to the 7-day default.
