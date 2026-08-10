---
task: T742
pr: pending
category: Fixed
release_note_required: true
---
- T742 — Made generated Pi Markdown file references clickable only when the active task context has a known target path.
  - Technical: Unknown or ambiguous bare file-shaped tokens remain inert while explicit Markdown links and raw URLs keep their existing behavior.
  - Risk/Migration: none.
