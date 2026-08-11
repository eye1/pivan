---
task: T759
pr: pending
category: Fixed
release_note_required: true
---
- T759 — Kept Kanban terminal close eligible when a merged task PR has local validation, smoke, release-note evidence, and exact task-linked registered asynchronous CI metadata while hosted checks are still pending.
  - Technical: Terminal verification now accepts strict repository PR metadata with matching PR, branch, task link, and registered async CI text as provenance, while preserving unregistered pending-check stops.
  - Risk/Migration: none.
