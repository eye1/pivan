---
task: T309
pr: pending
category: Fixed
release_note_required: true
---
- T309 — Fixed native harness sync so a primary checkout fast-forward materializes files added upstream instead of showing phantom local deletes.
  - Technical: replaced mixed-reset alignment with safe fast-forward alignment that refuses unsafe local overlaps with an actionable warning.
  - Risk/Migration: none.
