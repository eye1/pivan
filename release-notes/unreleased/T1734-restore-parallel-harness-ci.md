---
task: T1734
pr: pending
category: Changed
release_note_required: true
---

- T1734 — Routine hosted harness CI again runs the complete portable suite across two parallel standard Linux jobs, reverting the unreleased T1726 / PR #997 one-runner consolidation, which lengthened feedback without a demonstrated cost saving.
  - Technical: Restores `Harness tests (Linux 1/2)`, `Harness tests (Linux 2/2)` (four workers each) and the status-only `Harness tooling (Linux)` coordinator in Required CI; historical one-runner workflow versions stay interpretable without transferring results.
  - Risk/Migration: none; local and nightly full-suite entry points are unchanged.
