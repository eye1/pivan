---
task: T522
pr: pending
category: Fixed
release_note_required: true
---

- T522 — Fixed Cockpit live task display so multi-session Pi RPC work no longer lets ambiguous `.lock` activity from another task overwrite the selected session's task header or task tabs.
  - Technical: task activation now requires explicit session provenance when multiple Pi RPC sessions are registered, while Kanban start/resume and manual resume keep using their confident session IDs.
  - Risk/Migration: none.
