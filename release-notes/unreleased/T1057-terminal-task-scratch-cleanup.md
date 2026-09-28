---
task: T1057
pr: pending
category: Changed
release_note_required: true
---

- T1057 — Reclaim ordinary canonical scratch after Done or Cancelled, while retaining installable/distributable outputs for seven full days.
  - Technical: Coalesced native lifecycle/provenance wakeups reuse fresh retention safety checks, with workspace-open/daily catch-up. Worktree age, ownership and evidence holds remain unchanged; generic archives need an explicit distribution receipt.
  - Risk/Migration: Temporary logs/screenshots intentionally expire early; promote durable evidence before close. Matching packaged app/harness delivery is required; source delivery does not install or restart the running app.
