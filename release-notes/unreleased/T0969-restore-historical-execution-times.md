---
task: T0969
pr: pending
category: Fixed
release_note_required: true
---

- T0969 — Execution-time charts use one saved implementation-start timestamp. Manual and automatic task starts preserve and verify that field before reporting successful startup; missing evidence surfaces an error without automatically launching another worker.
  - Risk/Migration: Legacy resumes remain supported, but historical chart samples require a reviewed backfill into the new field. Upgrade app and harness consumers together before applying data changes: older versions reject the field. Session and creation-time estimates require explicit backfill approval; opening the chart never changes history. See [execution-time evidence](../../docs/execution-time-evidence.md).
