---
task: T781
pr: pending
category: Added
release_note_required: true
---
- T781 — Guided Create task sessions now record their planning-session cost on the created task and show it separately from implementation-session cost in task Details.
  - Technical: uses Pi RPC `get_session_stats.cost` after validated guided Create task association and stores the value as `planningSessionCostUsd` in `kanban.json`.
  - Risk/Migration: existing tasks without planning-cost metadata continue to display the existing not-recorded fallback.
