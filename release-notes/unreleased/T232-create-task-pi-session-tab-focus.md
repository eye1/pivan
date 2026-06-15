---
task: T232
pr: pending
category: Fixed
release_note_required: true
---
- T232 — Fixed guided Create task Pi sessions so the newly opened Create task tab becomes the active Pi tab even when another Pi session was already selected.
  - Technical: adds a narrow guided-session focus bridge in the Pi session panel and regression coverage that non-guided/Kanban registrations do not steal focus.
  - Risk/Migration: none.
