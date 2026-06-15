---
task: T239
pr: pending
category: Removed
release_note_required: true
---
- T239 — Removed the Kanban board search bar so the board relies on the existing Filters panel for narrowing cards.
  - Technical: Deletes the board-only search state, matching helper, filter pipeline term, empty-state search copy, and search input CSS while preserving sidebar file search and markdown preview search.
  - Risk/Migration: none.
