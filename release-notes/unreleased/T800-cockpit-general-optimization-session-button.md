---
task: T800
pr: pending
category: Added
release_note_required: true
---
- T800 — Added a Cockpit General action that opens a dedicated Pi session with bounded current-session evidence for optimization task analysis.
  - Technical: The generated prompt summarizes session metrics plus top/count General widget evidence without embedding raw tool-result bodies or full file contents, and includes the raw Pi session file path so the analysis session can inspect full outputs for root-cause enrichment.
  - Risk/Migration: none.
