---
task: T538
pr: pending
category: Changed
release_note_required: true
---
- T538 — Changed the toolbar memory indicator to show macOS physical footprint first when available, with explicit RSS fallback labelling.
  - Technical: The backend now parses bounded `footprint` output for the app and WebKit helpers while preserving RSS/process-tree diagnostics in the tooltip.
  - Risk/Migration: none.
