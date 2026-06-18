---
task: T311
pr: pending
category: Changed
release_note_required: true
---

- T311 — Cockpit General read widgets now show compact total-size badges and byte-based row size labels instead of character-count wording.
  - Technical: derives total and row labels from existing exact read-size metadata, preserving explicit unavailable-size suffixes.
  - Risk/Migration: none.
