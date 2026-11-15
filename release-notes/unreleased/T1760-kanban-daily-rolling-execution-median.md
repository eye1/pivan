---
task: T1760
pr: pending
category: Changed
release_note_required: true
---

- T1760 — Daily Kanban analytics now plots a pooled trailing 7-day rolling median of execution time (each local date plus the six before it, including days before the visible period) instead of a per-day median, so the line is readable on sparse days. Single-ticket windows plot, empty windows leave a real gap, and the tooltip shows the median with its contributing ticket count. Completion bars, selected-period statistics and Weekly are unchanged.
  - Technical: `deriveKanbanVelocity` adds an optional Daily-only `rollingExecutionTime` per bucket; the chart and accessible descriptions use it with no sample floor and `connectNulls` disabled for Daily.
  - Risk/Migration: read-only frontend projection; no data migration.
