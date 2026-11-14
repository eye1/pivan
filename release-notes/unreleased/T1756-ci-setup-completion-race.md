---
task: T1756
pr: pending
category: Fixed
release_note_required: true
---

- T1756 — Prevent false CI setup failures when a dependency supervisor finishes during a process identity check, including macOS nightly cancellation tests.
  - Technical: Recheck the atomic completion record after supervisor exit while retaining invocation identity validation and missing-result failures.
  - Risk/Migration: No configuration or migration required.
