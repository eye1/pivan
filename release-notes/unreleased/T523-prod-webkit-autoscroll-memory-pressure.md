---
task: T523
pr: pending
category: Fixed
release_note_required: true
---
- T523 — Reduced active Pi session render churn by bounding transcript auto-follow work and keeping more historical activity entries lazy/collapsed.
  - Technical: Auto-follow now skips no-op scroll writes, coalesces burst updates, pauses while hidden, and limits eager completed markdown/backlog rendering.
  - Risk/Migration: none.
