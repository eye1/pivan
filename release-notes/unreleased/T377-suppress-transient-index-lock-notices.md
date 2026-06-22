---
task: T377
pr: 242
category: Fixed
release_note_required: true
---
- T377 / PR #242 — Suppressed one-off harness cleanup `.git/index.lock` contention errors and now shows a brief informational retry notice only when the lock persists.
  - Technical: narrows suppression to the harness cleanup path and keeps non-lock Git cleanup failures persistent and actionable.
  - Risk/Migration: none.
