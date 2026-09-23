---
task: T1016
pr: pending
category: Changed
release_note_required: true
---

- T1016 — Kanban Task age filters now include tasks created, first started, or explicitly completed in the selected period, so older tasks with recent lifecycle events stay visible.
  - Risk/Migration: No stored dates are changed or backfilled. The 7-day default, Show all, and creation-based ordering are unchanged.
