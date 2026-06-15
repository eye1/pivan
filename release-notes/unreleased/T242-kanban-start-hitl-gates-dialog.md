---
task: T242
pr: pending
category: Added
release_note_required: true
---
- T242 — Added a Start task confirmation dialog for Kanban runs so operators can optionally require QA manual smoke or Review/PR human approval gates while leaving autonomous end-to-end execution as the default.
  - Technical: Selected gates are written to `kanban.md` and injected into the initial Pi prompt so dispatcher runs stop truthfully at requested HITL gates.
  - Risk/Migration: none.
