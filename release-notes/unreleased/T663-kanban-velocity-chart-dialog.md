---
task: T663
pr: pending
category: Added
release_note_required: true
---
- T663 — Added a Kanban Velocity dialog that charts completed tasks by day or week, stacked by epic, with accessible details and fixed-range totals.
  - Technical: derives completion timestamps from current successful Done task evidence in workspace summaries, preferring Kanban Done transitions before trace-heading fallback.
  - Risk/Migration: additive workspace summary field only; no task-file migration required.
