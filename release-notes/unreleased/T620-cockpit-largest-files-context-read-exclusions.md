---
task: T620
pr: pending
category: Fixed
release_note_required: true
---
- T620 — Kept Cockpit General's Largest files read focused on project files by moving skill, slash-command, and AGENTS.md context reads into Skills & commands read only.
  - Technical: reuses the context-read classifier for largest-file aggregation so context reads no longer inflate exact, unavailable, or total read counts.
  - Risk/Migration: none.
