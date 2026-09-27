---
task: T1045
pr: pending
category: Fixed
release_note_required: true
---

- T1045 — Kanban no longer guesses execution phases from checklist percentages, including 100%. Explicit checklist checkpoints keep phase and substate aligned, and generic running updates preserve the declared phase.
  - Technical: Adds validated `checklist update` with original checklist/Kanban digests, run identity, explicit phase reaffirmation, coordinated writers and actionable stale/incomplete-write diagnostics. Read-only verification and lifecycle finalization remain separate.
  - Risk/Migration: Requires a compatible app and packaged harness before adopting the new scaffold instructions. Historical schema-v1 tasks remain readable; no bulk migration or automatic app installation is performed. Direct edits and older writers are outside the coupled checkpoint guarantee.
