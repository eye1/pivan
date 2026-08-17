---
task: T798
pr: 679
category: Added
release_note_required: true
---
- T798 / PR #679 — Added an Elapsed indicator to the Pi session bottom status bar and unified the session indicator set (model, thinking level, context %, turns, cost, elapsed) across the Pi session view and the Cockpit General tab so both surfaces render the identical set.
  - Technical: Extracts the shared indicator set into a single `SessionIndicatorSet` component used by both `PiHarnessStatusBar` and `CockpitGeneralSessionStatusRow`; reuses the existing `deriveSessionElapsed` derivation unchanged.
  - Risk/Migration: none.
