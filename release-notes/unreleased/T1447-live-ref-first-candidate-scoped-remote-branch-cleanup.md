---
task: T1447
pr: pending
category: Fixed
release_note_required: true
---

- T1447 — Scheduled remote-branch cleanup now prioritizes live origin refs instead of spending its hourly window on already-absent saved branches. Earlier branches remain discoverable after a task switches to a followup, but only with committed exclusive ownership and all current deletion safeguards.
  - Technical: Reuses verified repository resolution, bounded candidate-specific history and fresh competing-claim checks; uncertain effects reconcile without replay. Local refs, worktrees, task packets and CI history remain untouched.
  - Risk/Migration: No metadata migration or faster cleanup cadence; incomplete or ambiguous ownership preserves the ref. Packaged adoption requires a later matching installation.
