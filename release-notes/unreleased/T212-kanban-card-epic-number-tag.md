---
task: T212
pr: pending
category: Changed
release_note_required: true
---
- T212 — Updated Kanban cards to show each task's epic number and removed the unreliable PR-ready card badge from the board.
  - Technical: derives the card tag from each card's epic metadata and keeps PR state available in detail/metadata surfaces without showing a card-level PR-ready signal.
  - Risk/Migration: none.
