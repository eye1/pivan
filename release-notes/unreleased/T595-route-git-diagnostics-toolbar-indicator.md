---
task: T595
pr: pending
category: Changed
release_note_required: true
---
- T595 — Routed native Pi and harness git sync diagnostics into the toolbar Git indicator so retryable lock contention no longer appears as a persistent generic toast while hard git issues remain visible with the existing repair-session affordance.
  - Technical: adds git diagnostic state to the Git slice and keeps network/CI-owned failures on their existing toolbar indicators.
  - Risk/Migration: none.
