---
task: T545
pr: pending
category: Fixed
release_note_required: true
---
- T545 — Restored Sidebar diffs for changed files in Pivan-managed Application Support worktrees while keeping unrelated external filesystem paths inaccessible.
  - Technical: HEAD and working-tree diff reads now share a canonical, diff-only authorization boundary for workspace and Pivan worktree roots.
  - Risk/Migration: none.
