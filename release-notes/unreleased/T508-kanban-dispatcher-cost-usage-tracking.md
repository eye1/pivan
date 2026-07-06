---
task: T508
pr: pending
category: Added
release_note_required: true
---
- T508 — Kanban dispatcher-managed Pi sessions now persist the latest cumulative session cost in `kanban.md` and show it in shared Kanban/Cockpit Details.
  - Technical: Cost refresh uses Pi RPC `get_session_stats.cost` after turn completion and is gated to dispatcher session context.
  - Risk/Migration: Existing tasks without recorded cost continue to show the no-cost fallback until a future dispatcher run writes cost.
