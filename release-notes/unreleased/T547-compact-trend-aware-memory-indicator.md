---
task: T547
pr: pending
category: Changed
release_note_required: true
---
- T547 — Made the toolbar memory signal compact and trend-aware, with quiet normal styling, conservative sustained-growth attention states, and clearly identified RSS fallback diagnostics.
  - Technical: Uses a bounded cache-aware physical-footprint history; repeated cached polls and RSS fallback values do not contribute trend evidence.
  - Risk/Migration: none.
