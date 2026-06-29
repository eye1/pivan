---
task: T416
pr: pending
category: Added
release_note_required: true
---
- T416 — Added a Sidebar Diff action for the harness repo that lets operators choose specific changed files, edit the commit message, then commit and push only those selected files.
  - Technical: The selected-file path validates harness-root paths, preserves unselected dirty files, and refreshes repo status plus the selected diff after completion.
  - Risk/Migration: none.
