---
task: T638
pr: 515
category: Changed
release_note_required: true
---

- T638 / PR #515 — Nightly macOS validation now uses a Linux preflight to skip unchanged scheduled runs before allocating a macOS runner while preserving manual, fail-open, and retry behavior.
  - Technical: qualifies scheduled-run history lookup with the repository and gates the macOS Tauri/coverage job through preflight outputs.
  - Risk/Migration: none.
