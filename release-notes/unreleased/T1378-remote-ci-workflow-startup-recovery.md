---
task: T1378
pr: pending
category: Fixed
release_note_required: true
---

- T1378 — Remote CI recognizes verified successful repairs of workflows that failed before creating jobs, removing stale failure alerts while preserving the original failure history.
  - Technical: Canonical workflow identity, complete job evidence, revision inclusion and provider order are required; unrelated failures and unavailable observations remain unchanged.
  - Risk/Migration: Requires a compatible app update; source delivery does not modify live incident records.
