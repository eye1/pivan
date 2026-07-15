---
task: T577
pr: pending
category: Fixed
release_note_required: true
---
- T577 — Kept pending Session tool-call elapsed timers accurate after switching Cockpit views or Pi sessions and returning.
  - Technical: Pending cards derive elapsed time from one stable tool-call start timestamp across streaming updates and fully-started rendering.
  - Risk/Migration: none.
