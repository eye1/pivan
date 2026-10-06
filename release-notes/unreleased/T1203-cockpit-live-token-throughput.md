---
task: T1203
pr: pending
category: Added
release_note_required: true
---

- T1203 — See live output speed, first-output wait, stream silence and retry/rate-limit signals beside the existing CLI status indicators in both Cockpit Indicators (formerly General) and Session.
  - Technical: Live tok/s is an approximate observed-output estimate; Last tok/s uses final reported output over the full response including wait. Tools/backoff/compaction are excluded and unavailable usage is not shown as zero. Measurements are transient and session-isolated, not provider benchmarks.
  - Risk/Migration: No stored-data migration; available in a subsequent app release/install.
