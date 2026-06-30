---
task: T445
pr: pending
category: Fixed
release_note_required: true
---
- T445 — Preserved unsent Cockpit Session Pi input drafts while switching to other Cockpit tabs and returning to the same session.
  - Technical: Drafts now live in session-scoped runtime state owned by the Pi session shell and are cleared on send, explicit clear, and session close.
  - Risk/Migration: none.
