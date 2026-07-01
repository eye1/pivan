---
task: T460
pr: pending
category: Fixed
release_note_required: true
---
- T460 — Bounded Pi activity and Cockpit result rendering so long sessions no longer retain large hidden tool-result bodies or closed details DOM in memory.
  - Technical: Adds a live full-body budget for recent Pi activity compaction, keeps Cockpit General largest-result rows summary-first, and unmounts lazy details content when rows close.
  - Risk/Migration: none.
