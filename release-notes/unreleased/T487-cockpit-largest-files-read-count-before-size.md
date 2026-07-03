---
task: T487
pr: pending
category: Changed
release_note_required: true
---
- T487 — Cockpit General now shows each Largest files read row as read count before aggregate size, including `1 read` for single-read files.
  - Technical: preserves existing file-read aggregation and ranking while changing only the row metadata presentation.
  - Risk/Migration: none.
