---
task: T164
pr: pending
category: Fixed
release_note_required: true
---
- T164 — Kanban terminal verification now treats merged PRs with local validation evidence and task-linked pending hosted checks as async CI hygiene instead of requiring operator intervention solely for pending hosted checks.
  - Technical: Keeps failed checks, unregistered pending checks, selected HITL gates, explicit hosted-CI gates, and open/unmerged PR gates fail-closed.
  - Risk/Migration: none.
