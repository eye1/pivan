---
task: T1690
pr: pending
category: Changed
release_note_required: true
---

- T1690 — Remote CI monitoring spends less time starting local Git processes while checking trusted repository configuration.
  - Technical: Initial and final catalog checks each acquire root, commit and branch identity in one Git invocation. Fresh CI acquisition, final trust checks, coverage and the three-minute cadence are unchanged.
  - Risk/Migration: No data migration or settings change. Source measurements do not guarantee installed or network latency.
