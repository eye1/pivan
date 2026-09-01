---
task: T842
pr: pending
category: Added
release_note_required: true
---
- T842 — Added a read-only Cockpit Git tab that shows task-associated working-tree changed files separately from Pi edit/write Diff history.
  - Technical: Matches recorded task repository metadata to existing multi-repo git status and reuses Sidebar Diff file-row navigation without commit, push, merge, or deploy controls.
  - Risk/Migration: none.
