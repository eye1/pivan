---
task: T2348
category: Changed
release_note_required: true
---

- T2348 — Cockpit Indicators now list every tool call lasting at least 20 seconds and every non-read tool result of at least 5 KB, not just the first ten. Shorter calls and smaller results are no longer shown.
  - Technical: Cutoffs are inclusive (20,000 ms and 5,120 bytes); the two Indicators lists no longer cap display rows at ten. Other widgets and totals are unchanged.
  - Risk/Migration: none.
