---
task: T1576
pr: pending
category: Changed
release_note_required: true
---

- T1576 — Reduce duplicate Cargo compilation during local final validation by sharing strict compiler flags between the Rust build and tests.
  - Technical: Tests retain isolated execution and strict warning enforcement; worktree targets and smoke isolation remain unchanged.
  - Risk/Migration: Tests now fail on compiler warnings, matching the existing strict build policy.
