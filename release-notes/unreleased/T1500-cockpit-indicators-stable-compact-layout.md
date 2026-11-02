---
task: T1500
pr: pending
category: Fixed
release_note_required: true
---

- T1500 — Cockpit Indicators now groups metrics and timing more compactly, keeps duration values intact, and reserves a small stable row so timing notes do not move neighboring widgets.
  - Timing mismatch notes appear only when the raw difference is at least one minute and greater than 2%; measurements and chart shares are unchanged.
  - Risk/Migration: none.
