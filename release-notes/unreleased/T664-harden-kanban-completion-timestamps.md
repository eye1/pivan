---
task: T664
pr: pending
category: Changed
release_note_required: true
---
- T664 — Hardened Kanban completion evidence so Done tasks have explicit timestamp transitions for Velocity analytics.
  - Technical: Added deterministic audit/backfill tooling and validator warnings for Done tasks missing valid completion transitions.
  - Risk/Migration: Historical backfill is additive in `kanban.json.transitions[]`; no top-level `completedAt` field is introduced.
