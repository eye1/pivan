---
task: T787
pr: pending
category: Changed
release_note_required: true
---
- T787 — Kanban task details and Cockpit Details now show Run state, Planning cost, and Implementation cost together in one compact indicator row, making completed guided/Kanban run summaries easier to scan.
  - Technical: Reordered the shared `KanbanTaskDetailContent` Operator next step metadata so the three indicators are grouped (`.kanban-detail-indicator-group`) before Execution model; added a narrow grid-group CSS class that keeps the indicators adjacent and ordered, with responsive wrapping only on narrow panes.
  - Risk/Migration: none — layout-only change; existing formatters, data sources, and metadata fields are preserved.
