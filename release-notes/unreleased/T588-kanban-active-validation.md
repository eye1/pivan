---
task: T588
pr: pending
category: Fixed
release_note_required: true
---
- T588 — Reduced false-red local harness Check results for active Kanban dispatcher runs by warning on bounded in-flight repository/PR metadata while keeping terminal validation strict.
  - Technical: canonical writers still use schema-v1 repository and PR records; worktree paths, refs, SHAs, and rich CI objects remain evidence rather than durable schema fields.
  - Risk/Migration: none.
