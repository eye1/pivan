---
task: T675
pr: pending
category: Changed
release_note_required: true
---
- T675 — Kept file-search interactions responsive on large workspaces by running recursive backend traversal on a blocking-safe job boundary and ignoring stale search completions after newer, hidden, disabled, or cleared queries.
  - Technical: preserves the existing `search_workspace_files` command payload/result shape while strengthening latest-query frontend guards.
  - Risk/Migration: none.
