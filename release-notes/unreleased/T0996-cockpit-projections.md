---
task: T0996
pr: pending
category: Fixed
release_note_required: true
---

- T0996 — Pending Cockpit task activation no longer recreates a closed session or assigns a different RPC session after a workspace refresh.
  - Technical: Cockpit artifact reads, activity projections and inspection UI now have explicit feature ownership and independently tested contracts; existing task-switch, missing-artifact and live-session behavior is preserved.
  - Risk/Migration: no data migration or backend change.
