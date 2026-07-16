---
task: T604
pr: pending
category: Internal
release_note_required: true
---
- T604 — Local harness checks now fail when a latest non-cancelled task checklist is missing canonical `**Created at:**` metadata, while intentionally cancelled tasks remain exempt.
  - Technical: validation runs through `pivan-harness validate-harness` so the GUI local-harness Check surfaces actionable checklist paths and repair guidance.
  - Risk/Migration: legacy non-cancelled tasks without creation metadata must be backfilled before the stricter check can pass.
