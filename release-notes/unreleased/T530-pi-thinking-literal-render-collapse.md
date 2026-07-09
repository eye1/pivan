---
task: T530
pr: pending
category: Fixed
release_note_required: true
---
- T530 — Restored literal rendering for Pi thinking output, including HTML-comment-looking provider/model text, while collapsing older thinking entries after the latest three to reduce Cockpit Session transcript noise.
  - Technical: removes thinking-text cleanup and applies a display-only collapse-depth policy for thinking entries.
  - Risk/Migration: none.
