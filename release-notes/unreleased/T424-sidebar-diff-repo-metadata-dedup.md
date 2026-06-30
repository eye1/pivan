---
task: T424
pr: pending
category: Changed
release_note_required: true
---
- T424 — Sidebar Diff: removed redundant worktree branch slug and visible absolute path from feature-worktree repo groups. The primary label already identifies the repo/worktree; the deduplicated summary keeps file counts, root kind, tracking status, and diff actions.
  - Technical: Conditional logic hides the branch pill for `feature-worktree` roots; the `diff-repo-path` full-`repoRoot` row is removed from all DiffRepoGroup instances.
  - Risk/Migration: none.
