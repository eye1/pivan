---
task: T1245
pr: pending
category: Fixed
release_note_required: true
---

- T1245 — Settle provably repaired old feature CI obligations even after their main obligations have retired or the merged PR head has advanced, retaining original failures and cancellations.
  - Technical: Reverify merged-revision inclusion, provider ordering and relevant job/input coverage from retained success history; missing proof stays active with a concrete diagnostic.
  - Risk/Migration: Compatible release/install adoption is separately authorized; source delivery does not rewrite live incident records or restart the operator app.
