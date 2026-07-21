---
task: T162
pr: pending
category: Fixed
release_note_required: true
---
- T162 — Fixed local harness Kanban validation so transition history with known `phase`, `evidence`, and `nextAction` metadata no longer fails local Check by itself.
  - Technical: Python schema validation now matches the app's first-class transition metadata while still rejecting unknown transition fields and unsafe lock/terminal states.
  - Risk/Migration: existing task state with this metadata is compatible; unrelated blocked locks still require normal task-state cleanup.
