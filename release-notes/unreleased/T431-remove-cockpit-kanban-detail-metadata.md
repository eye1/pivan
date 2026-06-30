---
task: T431
pr: pending
category: Removed
release_note_required: true
---
- T431 — Removed low-signal Deadline, Last heartbeat, Resume prompt, and Dirty state rows from Cockpit Details and the Kanban card detail surface.
  - Technical: display-only removal at the shared `KanbanTaskDetailContent` layer; scheduler/runtime/parser fields remain unchanged.
  - Risk/Migration: none.
