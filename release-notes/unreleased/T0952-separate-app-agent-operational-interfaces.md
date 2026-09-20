---
task: T0952
pr: pending
category: Changed
release_note_required: true
---

- T0952 — Separate application maintenance operations from the agent CLI while retaining workspace/guided-create readiness, automatic Check repair, remote CI hygiene, generated summaries and safe stale-process cleanup.
  - Technical: Versioned structured app operations distinguish observation from delegated checked merge, bind merges to the expected PR head, and bound operation lifetime. Existing agent commands remain available.
  - Risk/Migration: Deliver the app and packaged runtime together through a compatible unified installer; no automatic fallback to legacy mutating observation on version mismatch.
