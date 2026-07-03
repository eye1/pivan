---
task: T497
pr: pending
category: Changed
release_note_required: true
---
- T497 — Resumed Pi sessions that can be confidently matched to a RepoHub task now update the visible Sidebar Pi Sessions label to the task label format used by Kanban-started sessions.
  - Technical: Manual `/resume` reuses the shared task Pi session label formatter while preserving no-match and ambiguous-session no-op behavior.
  - Risk/Migration: none.
