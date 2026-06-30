---
task: T437
pr: pending
category: Changed
release_note_required: true
---
- T437 — Kanban cards are more compact: the lifecycle status badge (e.g. "Active", "Not started") is removed from per-card display and the lock indicator now sits at the right edge of the card title row.
  - Technical: removed `TaskStatusBadge` from `KanbanCardView` markup only; the title slug expands to fill available row width with text truncation. Lock icon is right-aligned via flex layout. Lane columns, detail-rail status, overlay badges, and tooltip status text are unchanged.
  - Risk/Migration: none.
