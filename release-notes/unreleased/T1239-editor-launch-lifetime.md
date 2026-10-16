---
task: T1239
pr: pending
category: Fixed
release_note_required: true
---

- T1239 — Stop editor session-dialog callbacks and mount cleanup from retaining obsolete workspace catalogs through shared launch scopes.
  - Technical: Isolate dialog visibility actions and mounted-ref cleanup while preserving callback identity, launch behavior and proposal-review cancellation.
  - Risk/Migration: none; no change to native session ownership or crash recovery.
