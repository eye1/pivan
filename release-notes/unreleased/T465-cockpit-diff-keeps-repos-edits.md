---
task: T465
pr: 337
category: Fixed
release_note_required: true
---
- T465 / PR #337 — Fixed Cockpit Diff so Pi-captured edits under `repos/**`, including task worktrees, stay visible even when their paths look like RepoHub harness files.
  - Technical: root workspace harness/task-state files outside `repos/**` remain filtered from Cockpit Diff.
  - Risk/Migration: none.
