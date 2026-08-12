---
task: T771
pr: pending
category: Fixed
release_note_required: true
---
- T771 — Cockpit General now reports Pivan skill helper Markdown reads and task `kanban.json` reads as context files instead of ordinary file reads.
  - Technical: extends context-read classification for recognized skill roots and canonical root task Kanban artifacts while preserving largest-file diagnostics for ordinary files.
  - Risk/Migration: none.
