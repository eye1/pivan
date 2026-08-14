---
task: T790
pr: pending
category: Fixed
release_note_required: true
---
- T790 — Prevented Cockpit Session from showing a duplicated assistant response when live finalization overlaps with restored session history.
  - Technical: Message finalization now carries Pi message IDs so compact durable assistant entries can block duplicate append fallbacks without hiding repeated answers from separate turns.
  - Risk/Migration: none.
