---
task: T1239
pr: pending
category: Fixed
release_note_required: true
---

- T1239 — Reduce unnecessary retention of older workspace catalogs by tree sizing, Cockpit tab layout and Kanban filter callbacks, without changing navigation or filter behavior.
  - Technical: Isolate long-lived callbacks from broad component lexical scopes; retain observer cleanup, focus and functional state updates. This addresses specific retaining paths, not all memory growth or proven overnight termination prevention.
  - Risk/Migration: No migration; session ownership and crash recovery are unchanged.
