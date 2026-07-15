---
task: T576
pr: pending
category: Fixed
release_note_required: true
---
- T576 — Kept text input responsive while multiple Pi sessions stream tool calls and workspace task summaries refresh.
  - Technical: bounds intermediate tool-argument preview events, preserves the final payload, moves recursive workspace scans off the UI thread, and rejects stale scan completions.
  - Risk/Migration: none.
