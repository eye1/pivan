---
task: T490
pr: pending
category: Added
release_note_required: true
---
- T490 — Added durable Kanban dispatcher execution-model traceability so task runs record and display the Pi model used, or a clear unresolved/default fallback when the exact model is unavailable.
  - Technical: Extends scheduler metadata parsing/writing and task detail rendering for the new execution-model field.
  - Risk/Migration: Existing `kanban.md` files without execution-model metadata continue to parse and display a placeholder.
