---
task: T751
pr: pending
category: Changed
release_note_required: true
---
- T751 — Added Cockpit Session prompt-entry history navigation so Up/Down can revisit live-session prompts while preserving unsent drafts.
  - Technical: Keeps the prompt history in session-local UI memory and preserves slash-command autocomplete arrow handling.
  - Risk/Migration: none.
