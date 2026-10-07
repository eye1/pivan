---
task: T1225
pr: pending
category: Fixed
release_note_required: true
---

- T1225 — Proven newer CI coverage no longer leaves obsolete failure or pending alarms blocking task completion and scoped validation.
  - Technical: Observer and terminal consumers share replacement receipts, preserve raw history, verify base-to-feature provider order, and acquire missing current PR identity conservatively.
  - Risk/Migration: Requires a compatible app/harness update; incomplete proof and independent safety gates still refuse completion. No historical task is repaired automatically.
