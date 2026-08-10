---
task: T729
pr: pending
category: Fixed
release_note_required: true
---
- T729 — Reduced compact Pi activity memory pressure by unmounting hydrated original-entry DOM when collapsed rows are closed while preserving on-demand Expand original behavior.
  - Technical: Compact activity rows now lazy-attach hydration bodies through the existing details unmount pattern.
  - Risk/Migration: none.
