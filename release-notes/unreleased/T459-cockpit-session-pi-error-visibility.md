---
task: T459
pr: pending
category: Fixed
release_note_required: true
---
- T459 — Surface terminal Pi/provider errors such as `Error: 402 Insufficient Balance` in Cockpit Session instead of leaving them hidden in Pi logs.
  - Technical: classifies terminal Pi stderr failures and includes top-level Pi error records in session-history activity while preserving context-overflow auto-compaction recovery.
  - Risk/Migration: none.
