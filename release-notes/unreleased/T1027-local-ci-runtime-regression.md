---
task: T1027
pr: pending
category: Fixed
release_note_required: true
---

- T1027 — Reduce local validation overhead from repeated Git selection in portable test fixtures, without dropping tests or required build stages.
  - Technical: Disposable fixtures validate compatible Git once per test session; production Git/gh adapters remain unchanged. Local CI now reports stage and total elapsed seconds, including failed or interrupted stages.
  - Risk/Migration: No installation or configuration change; available when updating the source checkout.
