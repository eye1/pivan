---
task: T736
pr: pending
category: Changed
release_note_required: true
---
- T736 — Hid routine Pi lifecycle/status-only bookkeeping rows from the Cockpit Session transcript while keeping actionable error, abort, and recovery status messages visible.
  - Technical: preserves Pi RPC lifecycle/read-model diagnostics and filters the Session activity render plan conservatively.
  - Risk/Migration: none.
