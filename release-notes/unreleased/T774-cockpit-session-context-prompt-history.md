---
task: T774
pr: pending
category: Fixed
release_note_required: true
---
- T774 — Fixed Cockpit Session prompt history so `Up`/`Down` recall prior user prompts from the session activity context after returning to the Session surface.
  - Technical: Removes redundant hook-local submitted-prompt history and keeps only local draft/cursor navigation state.
  - Risk/Migration: none.
