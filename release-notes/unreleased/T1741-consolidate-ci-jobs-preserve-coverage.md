---
task: T1741
pr: pending
category: Changed
release_note_required: true
---

- T1741 — Consolidated routine CI jobs to reduce repeated runner setup while retaining required validation.
  - Technical: Rust checks and tests now use two jobs, frontend checks include production dead-code analysis, and repository checks share classification. All three frontend test shards and both harness batches remain required when applicable.
  - Risk/Migration: Combined jobs can change elapsed time and start with cold caches; Required CI remains the protected completion check.
