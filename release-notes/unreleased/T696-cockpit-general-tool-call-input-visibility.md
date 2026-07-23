---
task: T696
pr: pending
category: Fixed
release_note_required: true
---
- T696 — Fixed Cockpit General failed tool-call cards so expanded Input shows the original command when available instead of duplicating boundary error results.
  - Technical: recovers matching streaming tool-call input for General failed calls and largest tool-result cards when a full tool-use entry is unavailable.
  - Risk/Migration: none.
