---
task: T1811
pr: pending
category: Changed
release_note_required: true
---

- T1811 — Task details now place the Task files section just above Raw transitions and warnings in both Kanban and Cockpit, so file navigation no longer interrupts the upper detail information.
  - Technical: Moved the existing Task files JSX block in the shared `KanbanTaskDetailContent` renderer; no copy, styling or behavior changes.
  - Risk/Migration: none.
