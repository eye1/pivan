---
task: T1359
pr: pending
category: Fixed
release_note_required: true
---

- T1359 — Old tasks with empty branch fields no longer block cleanup of independently verified origin feature branches. Already-absent branches skip expensive deletion checks.
  - Technical: Empty features are neither candidates nor wildcard claims; explicit feature/base conflicts still preserve refs. Shares bounded planning catalogs, refreshes proof before deletion, and reports incomplete physical-worktree associations without aborting sibling cleanup.
  - Risk/Migration: Unknown or conflicting ownership still preserves branches. No historical metadata migration, local-ref deletion, or retention-timing change; requires a matching app update.
