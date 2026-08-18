---
task: T813
pr: pending
category: Fixed
release_note_required: true
---
- T813 — Restored resumed Cockpit Diff entries for Pi `write` calls that persist current `file_path`/`text` tool arguments.
  - Technical: Live write finalizer coverage now also locks the current argument shape with focused Rust regression coverage.
  - Risk/Migration: none.
