---
task: T825
pr: pending
category: Changed
release_note_required: true
---
- T825 — Added a one-command task source setup helper that resolves the active epic repo, creates a short task-local source-worktree alias, and records Kanban repository metadata for dispatched workers.
  - Technical: Dispatcher prompts now prefer `pivan-harness task-source-setup <task-path>` instead of hard-coding the Pivan repository-specific worktree command.
  - Risk/Migration: none.
