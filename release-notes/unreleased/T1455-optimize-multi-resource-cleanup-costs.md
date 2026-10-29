---
task: T1455
pr: pending
category: Fixed
release_note_required: true
---

- T1455 — Reduce scheduled cleanup costs for backlogs with many real resources and noisy task history, allowing more independently safe origin-branch cleanup within the existing time budget.
  - Technical: Batch bounded immutable Git evidence reads, reuse sweep-local ref grammar checks, and retain complete logical-stage totals after diagnostic sample eviction. Fresh destructive-operation proofs, journals, limits and hourly cadence remain unchanged.
  - Risk/Migration: No migration or retention-policy change; installed apps require a separately delivered compatible update.
