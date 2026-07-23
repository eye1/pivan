---
task: T695
pr: pending
category: Changed
release_note_required: true
---
- T695 — New AI Session Resume mode now lists recent sessions inline, requires an explicit selection, and resumes the selected history directly without opening a second picker.
  - Technical: Reuses the existing bounded Pi session-list source and shared resumed-session state loading for the inline and existing picker flows.
  - Risk/Migration: none.
