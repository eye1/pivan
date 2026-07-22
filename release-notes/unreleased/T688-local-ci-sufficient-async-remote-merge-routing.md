---
task: T688
pr: pending
category: Changed
release_note_required: true
---
- T688 — Treat sufficient local CI/build evidence as enough for eligible Kanban merge routing, leaving pending hosted remote CI to app-owned asynchronous hygiene instead of requiring Pi/operator wait loops.
  - Technical: Preserves failed-check, branch-protection refusal, selected HITL, validation, smoke, and release/deploy gates.
  - Risk/Migration: none.
