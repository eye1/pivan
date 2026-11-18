---
task: T1795
pr: pending
category: Fixed
release_note_required: true
---

- T1795 — Repair Rust dependency caching in push CI, nightly macOS validation and offline memory-analysis checks after Cargo's build-directory layout change, without changing warning enforcement or test coverage.
  - Technical: Upgrade the Rust toolchain action to v2 with explicit warning inputs and fresh cache namespaces; the first run is cold before subsequent dependency reuse.
  - Risk/Migration: No app installation or operator migration; hosted cache storage grows as repaired caches are saved.
