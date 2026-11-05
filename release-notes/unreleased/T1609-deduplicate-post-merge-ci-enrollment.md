---
task: T1609
pr: pending
category: Fixed
release_note_required: true
---

- T1609 — Repeated post-merge CI enrollment retains one request and accumulates required checks without resetting failures. Task Details groups proven duplicate run/repair entries while keeping original evidence accessible.
  - Risk/Migration: No live migration or alarm dismissal. Ambiguous workflow identity stays separate; older digest-only readers may conservatively refuse enriched contracts until compatible adoption.
