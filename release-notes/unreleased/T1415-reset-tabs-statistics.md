---
task: T1415
pr: pending
category: Fixed
release_note_required: true
---

- T1415 — Recover selected sidebar, Files and cockpit tabs and observed session statistics after a UI-only reset while native sessions continue.
  - Technical: Retains bounded observed phase totals, excludes the uncaptured reset gap and hydrates matching native statistics without restarting workers or recounting calls.
  - Risk/Migration: No disk-backed navigation or phase timing; full app restart remains blank. Uncaptured observations can be lost.
