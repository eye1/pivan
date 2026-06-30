---
task: T450
pr: 320
category: Changed
release_note_required: true
---
- T450 / PR #320 — Replaced Cockpit General's Markdown-only read widget with a Largest files read widget that ranks successful read-equivalent file reads by exact byte size across all file types.
  - Technical: Mirrors Largest tool results top-10, total exact size, and size-unavailable semantics for `read` and `hypa_read` activity.
  - Risk/Migration: none.
