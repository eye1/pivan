---
task: T1858
pr: pending
category: Changed
release_note_required: true
---

- T1858 — Kanban and Cockpit task details use shorter summary labels: Status, Progress, Lane, Impl. Cost and Execution. Values, order and the Planning cost field are unchanged.
  - Technical: label-only change in `KanbanTaskDetailContent.tsx`; tests updated in the Kanban board, Kanban task detail and Cockpit detail suites.
  - Risk/Migration: none.
