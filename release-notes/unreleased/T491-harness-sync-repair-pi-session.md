---
task: T491
pr: 361
category: Added
release_note_required: true
---
- T491 / PR #361 — Added a clickable harness out-of-sync toolbar indicator that opens the standard Pi session model/thinking dialog and launches a guided repair session with bounded sync diagnostics.
  - Technical: the repair prompt includes the harness root, branch/upstream, ahead/behind counts, and capped changed-file status from the current GUI git snapshot before asking Pi to re-check live state.
  - Risk/Migration: none.
