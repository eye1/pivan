---
task: T799
pr: pending
category: Fixed
release_note_required: true
---
- T799 — Fixed planner-created task detection so Epic assistant sessions show the ticket they publish in Cockpit after successful stub creation.
  - Technical: Extends the strict guided Create association gate to recognize Epic assistant planner sessions while preserving canonical helper/result/session provenance checks.
  - Risk/Migration: none.
