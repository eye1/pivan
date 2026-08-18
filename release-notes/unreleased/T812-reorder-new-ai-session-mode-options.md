---
task: T812
pr: pending
category: Changed
release_note_required: true
---
- T812 — The New AI Session dialog now lists mode options as Create task → Epic assistant → Resume existing session → Plain session, promoting guided flows above the resume picker.
  - Technical: Reordered the mode radio DOM order in `NewPiSessionModeOptions` and aligned `MODE_LABELS` key order; labels, descriptions, behavior, and default mode are unchanged.
  - Risk/Migration: none.
