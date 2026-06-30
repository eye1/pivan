---
task: T447
pr: pending
category: Fixed
release_note_required: true
---
- T447 — Restored Cockpit Session tool-call cleanup so completed streamed tool calls collapse into their final summary/result entry instead of leaving the live streaming card expanded in the feed.
  - Technical: Reverted the T436 AI Trace tool-call layout experiment and suppresses stale `tool-call-streaming` entries once a matching completed tool-use/result exists.
  - Risk/Migration: none.
