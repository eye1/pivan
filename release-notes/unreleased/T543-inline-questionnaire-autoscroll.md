---
task: T543
pr: pending
category: Fixed
release_note_required: true
---
- T543 — Kept inline Pi questionnaires fully visible at the activity-feed bottom after their layout settles, while preserving intentional manual scrollback.
  - Technical: Idle and running transcript DOM growth now share the bounded, coalesced follow-latest scheduler.
  - Risk/Migration: none.
