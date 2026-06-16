---
task: T259
pr: pending
category: Changed
release_note_required: true
---
- T259 — Grouped the Kanban Filters toolbar action directly with `+T` Create task so task creation and board filtering controls sit together in the Editor toolbar.
  - Technical: preserves the existing Kanban-only visibility, filter toggle state, ARIA contract, and filter panel behavior while changing only toolbar placement/grouping.
  - Risk/Migration: none.
