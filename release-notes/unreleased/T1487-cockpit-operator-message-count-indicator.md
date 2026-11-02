---
task: T1487
pr: pending
category: Added
release_note_required: true
---

- T1487 — Cockpit Indicators now shows a positive-only Operator messages count from the full saved session, including retained branches and image-only messages.
  - Technical: The count subtracts one assumed initial prompt from saved user messages for every session type. It is an arithmetic proxy, not human-origin classification; automated user messages also count. Unavailable totals stay hidden.
  - Risk/Migration: No transcript changes or migration.
