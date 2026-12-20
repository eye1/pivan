---
task: T2351
category: Added
release_note_required: true
---

- T2351 — Kanban analytics Daily tooltip now shows the hovered day's median execution time, labeled separately from the 7-day rolling median.
  - Technical: The day's median uses that local day's eligible completed tickets, from one ticket upward; it shows unavailable when none are eligible. Weekly and Monthly tooltips and the five-ticket floor elsewhere are unchanged.
  - Risk/Migration: none.
