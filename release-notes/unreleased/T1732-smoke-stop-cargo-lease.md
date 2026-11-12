---
task: T1732
pr: pending
category: Fixed
release_note_required: true
---

- T1732 — Starting a new disposable smoke run immediately after stopping the previous run no longer intermittently reports a busy Cargo writer.
  - Technical: Release the supervisor's checkout lease after owned-process cleanup and before publishing its terminal receipt; retain active-run exclusion and cleanup failures.
  - Risk/Migration: none.
