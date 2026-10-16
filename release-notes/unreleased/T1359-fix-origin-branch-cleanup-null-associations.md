---
task: T1359
pr: pending
category: Fixed
release_note_required: true
---

- T1359 — Old tasks with missing branch names no longer block independently safe origin feature-branch cleanup when verified historical PR evidence identifies a different branch.
  - Technical: Reuses bounded planning evidence, refreshes ownership proof before deletion, and reports incomplete physical-worktree associations without aborting sibling cleanup.
  - Risk/Migration: Unknown or conflicting ownership still preserves branches. No historical metadata migration, local-ref deletion, or retention-timing change; requires a matching app update.
