---
task: T1372
pr: 617
category: Changed
release_note_required: true
---

- T1372 / PR #617 — Portable Linux harness CI runs two complete, disjoint test batches on standard runners, with four pytest workers each and the same eight-worker total. Redundant test setup, repeated scenarios and an arbitrary lock-test delay are reduced.
  - Technical: The stable `Harness tooling (Linux)` check requires both batches to pass. Pinned dependencies, full local/nightly/standalone entry points, failure reporting and independent mutable Git fixtures remain intact; historical timing hints schedule work, never cache test results.
  - Risk/Migration: Linux CI adds two named batch checks and a status-only logical coordinator. Incremental CI retains earlier workflow identities and binds the new workflow/selector; no installed-runtime update is performed by this PR.
