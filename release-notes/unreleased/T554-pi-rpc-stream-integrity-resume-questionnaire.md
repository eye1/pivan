---
task: T554
pr: pending
category: Fixed
release_note_required: true
---
- T554 — Restored complete Pi session output, questionnaire rendering, and a responsive `/resume` picker when Pivan has a large session history.
  - Technical: keeps naming callbacks fresh without rebuilding the active Pi RPC listener set and preselects 30 recent session files before parsing JSONL metadata, preserving shared-listener backpressure and close cleanup.
  - Risk/Migration: none.
