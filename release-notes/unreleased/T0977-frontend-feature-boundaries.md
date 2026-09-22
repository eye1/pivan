---
task: T0977
pr: pending
category: Internal
release_note_required: true
---

- T0977 — Frontend changes now have explicit feature owners and checked dependency boundaries, starting with Kanban task eligibility.
  - Technical: Board and Start share a framework-independent eligibility contract; resolved-import checks, an exact migration ledger and connected cancellation/rejection tests protect future refactors.
  - Risk/Migration: No task-data migration, visible behavior or native admission change.
