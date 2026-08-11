---
task: T747
pr: pending
category: Changed
release_note_required: true
---
- T747 — Suppressed the routine Cockpit Session message that said Pi was quiet and checking RPC state, while keeping actual quiet-session recovery diagnostics visible.
  - Technical: quiet-run RPC reconciliation still runs and remains covered by focused ActivityFeed/Pi RPC liveness tests.
  - Risk/Migration: none.
