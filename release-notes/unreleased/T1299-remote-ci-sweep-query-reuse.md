---
task: T1299
pr: pending
category: Changed
release_note_required: true
---

- T1299 — Remote CI workspace sweeps reuse identical provider reads across tasks, reducing redundant work without changing CI decisions or merge authority.
  - Technical: The existing bounded cache lasts for one sweep only; subsequent observations and merge-sensitive checks remain fresh.
  - Risk/Migration: No migration or cadence change; installed monitoring needs a compatible release/install.
