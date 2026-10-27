---
task: T1430
pr: pending
category: Changed
release_note_required: true
---

- T1430 — Scheduler Session maintenance now separates monitored sessions, executing checks and recorded conditions to review. Failures and unavailable evidence stay visible, recognizable session labels replace opaque default IDs, and routine inactive history is collapsed separately.
  - Technical: Read-only presentation; check cadence, execution and bounded observation retention are unchanged. Missing reasons/deadlines remain explicit, and check success is not task progress or overall health.
  - Risk/Migration: none.
