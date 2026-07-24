---
task: T710
pr: pending
category: Fixed
release_note_required: true
---
- T710 — Fixed Cockpit General thresholded widgets so totals and shown-of-total denominators count all eligible records while the visible top lists remain threshold-filtered.
  - Technical: Largest tool-result and file-read total badges now sum exact records before threshold filtering, including below-threshold-only sessions.
  - Risk/Migration: none.
