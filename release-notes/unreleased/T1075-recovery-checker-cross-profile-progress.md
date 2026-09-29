---
task: T1075
pr: pending
category: Fixed
release_note_required: true
---

- T1075 — Recovery diagnosis now preserves verified repair progress when later final checks or smoke expose a new failure, without falsely treating successful checks as recurring failures.
  - Technical: Retains repaired failure identities across validation stages, rejects recurring failures and repeated successful commands, and documents tested fail-closed checker invocation.
  - Risk/Migration: No ledger migration or new execution authority. Existing gates, hard limits, reassessment and complete final validation remain required; source delivery does not install the checker or resume incident tasks.
