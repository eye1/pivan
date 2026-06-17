---
task: T274
pr: pending
category: Changed
release_note_required: true
---
- T274 — Simplified Kanban `Resume task run` so resumed Pi sessions receive only the short `resume work` input instead of a full dispatcher-context prompt.
  - Technical: Preserves the existing preserved-session switch and task/run writeback while trimming the actual Pi input and regression-covering the exact message.
  - Risk/Migration: none.
