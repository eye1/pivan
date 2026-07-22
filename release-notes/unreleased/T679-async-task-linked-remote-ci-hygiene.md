---
task: T679
pr: pending
category: Changed
release_note_required: true
---
- T679 — Starts separating task completion from task-linked remote CI hygiene by adding a backward-compatible Kanban `remoteCi` metadata contract and terminal-policy support for registered pending remote CI.
  - Technical: Existing Kanban records remain schemaVersion 1-compatible when `remoteCi` is absent; registered pending remote CI no longer counts as a terminal PR-check blocker after a PR is merged and other close gates pass.
  - Risk/Migration: none for existing tasks that are not enrolled in remote CI monitoring.
