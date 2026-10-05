---
task: T1172
pr: pending
category: Fixed
release_note_required: true
---

- T1172 — Pi errors now retain safe retry guidance and task-worktree paths instead of falsely redacting the rest of the message.
  - Technical: Native and frontend diagnostic boundaries mask credential values, including quoted and multiple values, while preserving existing display limits and live/history lifecycle behavior.
  - Risk/Migration: No migration; previously truncated diagnostic projections cannot be reconstructed.
