---
task: T433
pr: pending
category: Fixed
release_note_required: true
---
- T433 — Auto-resolved safe operational harness branch divergence that previously stopped native sync before generated-summary conflict regeneration, and added a temporary toolbar indicator while the harness checkout is ahead or behind `origin/main`.
  - Technical: only operational harness state commits and regenerable generated summaries are eligible; unsafe local commits and mixed conflicts still stop for operator review.
  - Risk/Migration: none.
