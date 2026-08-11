---
task: T755
pr: pending
category: Fixed
release_note_required: true
---
- T755 — Pi read-file references can now preview eligible files from Pivan-managed task worktrees as read-only tabs instead of reporting that the path is outside the workspace.
  - Technical: Preview reads now authorize canonical descendants of the configured Pivan worktree root while project-tree browsing and write operations remain workspace-only.
  - Risk/Migration: none.
