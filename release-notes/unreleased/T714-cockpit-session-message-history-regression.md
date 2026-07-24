---
task: T714
pr: pending
category: Fixed
release_note_required: true
---
- T714 — Restored Cockpit Session message-entry recall so pressing Up on an empty entry brings back the most recently sent message for edit and resend.
  - Technical: Handles empty-entry recall before stale slash-command autocomplete state can consume the ArrowUp key.
  - Risk/Migration: none.
