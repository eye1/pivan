---
task: T379
pr: pending
category: Fixed
release_note_required: true
---
- T379 — Stabilized the Cockpit Latest AI footer while browsing tool calls, remembered Latest AI category filters when returning to Cockpit, and expanded tool-call/read details by default.
  - Technical: Latest AI now uses a dedicated scroll body above its footer, stores category filter intent in session-scoped UI preferences, and opts into expanded tool content without changing the Session feed defaults.
  - Risk/Migration: none.
