---
task: T0217
pr: pending
category: Fixed
release_note_required: true
---

- T0217 — Foreground CI observation can recover from verified transient result snapshots without requiring a manual restart.
  - Technical: Reobservation stays within the existing deadline and retains strict current-head, attempt, source and independent merge checks.
