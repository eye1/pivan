---
task: T1102
pr: pending
category: Fixed
release_note_required: true
---

- T1102 — Remote CI hygiene no longer reports a completed base/main request as failed when stored evidence already proves the required SHA passed and a later descendant main run was merely cancelled.
  - Technical: Preserves raw run history while projecting effective active-request evidence from the successful required-SHA run.
  - Risk/Migration: Already-stale task metadata updates after the packaged observer runs again; no manual task cleanup is included.
