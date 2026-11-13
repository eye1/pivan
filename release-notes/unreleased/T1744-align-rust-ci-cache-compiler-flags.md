---
task: T1744
pr: pending
category: Changed
release_note_required: true
---

- T1744 — Align routine Rust CI cache inputs with the compiler flags used for builds and tests, enabling compatible dependency reuse without reducing validation.
  - Risk/Migration: The corrected cache identity starts cold; warm-run savings depend on actual runner and cache conditions.
