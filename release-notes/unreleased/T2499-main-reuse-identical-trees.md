---
task: T2499
category: Changed
release_note_required: true
---

- T2499 — CI on `main` now reuses the branch result for identical code unless the merge changes CI rules, dependencies or toolchain.
  - Technical: scripts, tests, fixtures and size or ratchet records no longer force a second run. The `Change scope` job log gives the reuse or refusal reason.
  - Risk/Migration: `main` loses a second run of identical code that can occasionally expose a flaky test.
