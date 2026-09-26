---
task: T1038
pr: pending
category: Fixed
release_note_required: true
---

- T1038 — Keep local task-launch and recovery state out of workspace Git noise while preserving tracked task-ID migration evidence.
  - Risk/Migration: No data is deleted and startup authority is unchanged. Existing workspaces need reviewed ignore-rule alignment; ignored state must not be purged as scratch.
