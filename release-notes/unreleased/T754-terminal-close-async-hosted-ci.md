---
task: T754
pr: pending
category: Fixed
release_note_required: true
---
- T754 — Kept Kanban terminal close from stopping solely on pending hosted CI when a merged task PR already has sufficient local validation, smoke, release-note evidence, and task-linked asynchronous remote-CI provenance.
  - Technical: Terminal verifier/finalizer routing now recognizes registered task-pr transition evidence and pending remote-CI history while preserving failed, unregistered, explicit hosted-CI, HITL, open-PR, and incomplete-local-evidence gates.
  - Risk/Migration: none.
