---
task: T687
pr: pending
category: Fixed
release_note_required: true
---
- T687 — Fixed Kanban cards so valid remote-CI metadata no longer creates a misleading metadata-warning badge.
  - Technical: the Rust backend parser now recognizes and validates the optional `remoteCi` domain used by task-linked CI history.
  - Risk/Migration: none.
