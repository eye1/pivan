---
task: T0204
pr: pending
category: Fixed
release_note_required: true
---

- T0204 — Preserve pending feature-CI observations when enrolling merged changes for base CI, and report busy close enrollment with an explicit recovery command instead of a traceback.
  - Technical: Actual lock contention remains a non-success partial close tail; explicit recovery preserves original completion, request identity and provider history.
  - Risk/Migration: No schema migration or automatic historical repair; installed tooling requires a separate compatible update.
