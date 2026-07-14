---
task: T569
pr: pending
category: Fixed
release_note_required: true
---
- T569 — Fixed unified installer `--version` package runs so temporary source version metadata is restored after both successful and failed packaging.
  - Technical: keeps collision-safe backups outside destructive staging cleanup, preserves the original failure status, and removes temporary backups after restoration.
  - Risk/Migration: none.
