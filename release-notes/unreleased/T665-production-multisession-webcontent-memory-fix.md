---
task: T665
pr: pending
category: Changed
release_note_required: true
---
- T665 — Expanded production-safe memory exports with redacted per-process and per-session summaries so high-memory multi-session reports can distinguish WebKit helpers from direct child-process cohorts without exposing prompt or transcript content.
  - Technical: adds bounded process details and per-session activity distributions to the existing `pivan.memory-diagnostic.v1` export schema.
  - Risk/Migration: none; existing export fields remain compatible and the new fields are additive.
