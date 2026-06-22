---
task: T356
pr: pending
category: Fixed
release_note_required: true
---
- T356 — Resuming a Pi session with a recognizable RepoHub task reference now populates the live Cockpit task tabs for that task without changing sidebar/task selection or sending an automatic follow-up prompt.
  - Technical: adds validated task-reference inference for manual `/resume` and preserves explicit Kanban Resume task context.
  - Risk/Migration: none.
