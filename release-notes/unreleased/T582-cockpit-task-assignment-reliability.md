---
task: T582
pr: pending
category: Fixed
release_note_required: true
---
- T582 — Made Cockpit task assignment follow the active Pi session reliably when a session starts on a task, switches tasks, resumes prior work, or refreshes task artifacts.
  - Technical: Session-scoped assignment now wins over stale launch context after explicit same-session evidence, and stale artifact reads are rejected after task switches.
  - Risk/Migration: none.
