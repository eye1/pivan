---
task: T740
pr: pending
category: Fixed
release_note_required: true
---

- T740 — Fixed Cockpit Session transcripts so sending a follow-up prompt keeps the previous assistant response intact and shows the prompt only once.
  - Technical: User-role Pi RPC `message_end` events no longer reconcile assistant activity, and assistant finalization is bounded to the current turn.
  - Risk/Migration: none.
