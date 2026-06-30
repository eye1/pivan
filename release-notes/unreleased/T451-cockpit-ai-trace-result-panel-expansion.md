---
task: T451
pr: pending
category: Fixed
release_note_required: true
---
- T451 — Fixed Cockpit AI Trace tool-call Result panels so large results expand within the selected card before their content starts scrolling.
  - Technical: keeps the scroll ownership scoped to the AI Trace selected tool-call layout so the live Session transcript renderer is unchanged.
  - Risk/Migration: none.
