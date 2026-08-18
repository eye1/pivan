---
task: T814
pr: pending
category: Fixed
release_note_required: true
---
- T814 — Restored Cockpit Diff routing for live/new Pi RPC `write` calls whose backend file-edit events arrive before the React Pi tab has hydrated its cockpit session id.
  - Technical: File-edit routing now trusts the backend-scoped cockpit session id during startup/initial-prompt races and uses that resolved target for diff-record de-duplication.
  - Risk/Migration: none.
