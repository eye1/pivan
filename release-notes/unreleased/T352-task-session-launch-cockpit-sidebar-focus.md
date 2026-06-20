---
task: T352
pr: pending
category: Changed
release_note_required: true
---
- T352 — Task-started Pi sessions now land directly in Sidebar Pi Sessions and Cockpit Session after guided Create task or Kanban Start launches.
  - Technical: The explicit launch thunks switch Sidebar/Cockpit UI state only for user-started task sessions while preserving passive registration, manual Pi session, and Kanban Resume behavior.
  - Risk/Migration: none.
