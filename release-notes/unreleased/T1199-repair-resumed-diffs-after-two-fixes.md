---
task: T1199
pr: pending
category: Fixed
release_note_required: true
---

- T1199 — Kanban Resume now restores recorded file edits in Cockpit Diff, including source-worktree paths and edits older than the recent chat history, without waiting for a new edit.
  - Technical: Both resume routes share historical activity/diff publication; Kanban retains its explicit task assignment, saved name, approval gates and continuation-input rules.
  - Risk/Migration: No stored-session migration. Requires an updated app; existing saved sessions are not rewritten.
