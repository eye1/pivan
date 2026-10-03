---
task: T1127
pr: pending
category: Fixed
release_note_required: true
---

- T1127 — Rust CI now provisions the supported Node.js 22 runtime for native Pi authentication tests and npm-based format checks instead of relying on the runner's ambient tools.
  - Technical: Adds Node setup to the Rust job matrix with a job-scoped regression; no test assertions or CI protections are relaxed.
  - Risk/Migration: CI-only prerequisite fix; no application release, installation or operator-app restart.
