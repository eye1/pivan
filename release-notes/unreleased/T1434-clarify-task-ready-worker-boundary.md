---
task: T1434
pr: pending
category: Fixed
release_note_required: true
---

- T1434 — Clarify that default `task-ready` is a creator launch handoff, not an existing worker's authorization check, with truthful CLI help and missing-origin diagnostics plus matching worker instructions.
  - Risk/Migration: Command modes and safety checks are unchanged; installed apps/runtime need a later compatible update to receive the wording and guidance.
