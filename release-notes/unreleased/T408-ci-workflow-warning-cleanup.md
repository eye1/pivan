---
task: T408
pr: 277
category: Changed
release_note_required: true
---

- T408 / PR #277 — Cleaned up RepoHub CI workflow warnings by pinning Rust jobs to macOS 15, upgrading coverage artifact actions to Node 24-compatible versions, and removing the preloaded untrusted `aws/tap` before Rust setup.
  - Technical: Preserves the existing fail-closed path classifier and heavy CI job coverage while reducing hosted-runner deprecation/trust noise.
  - Risk/Migration: none.
