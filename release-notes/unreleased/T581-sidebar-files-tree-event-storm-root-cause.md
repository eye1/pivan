---
task: T581
pr: pending
category: Fixed
release_note_required: true
---

- T581 — Fixed Sidebar Files tree instability by replacing broad canonical repository/worktree source-file watching with low-noise repository-list and Git metadata freshness.
  - Technical: selected-workspace task artifacts remain recursively watched, while external source churn no longer enters the frontend file-watcher route lane.
  - Risk/Migration: none.
