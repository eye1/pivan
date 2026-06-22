---
task: T360
pr: pending
category: Fixed
release_note_required: true
---
- T360 — Made the live Cockpit toolbar button and ⌘5 shortcut open Cockpit idempotently instead of hiding it or restoring a previous editor tab.
  - Technical: Adds a dedicated open-only Cockpit user-intent path while preserving the internal dev-bridge toggle path.
  - Risk/Migration: none.
