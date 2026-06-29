---
task: T406
pr: pending
category: Fixed
release_note_required: true
---
- T406 — Cockpit General now shows every failed tool call retained in the live session activity instead of silently showing only the newest six, while keeping Largest tool results explicitly capped with shown-of-total copy.
  - Technical: Failed tool rows now render the full derived list, and Largest tool results reports top-10 rows as exact shown-of-total when more exact rows are available.
  - Risk/Migration: none.
