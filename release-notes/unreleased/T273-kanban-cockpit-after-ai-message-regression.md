---
task: T273
pr: pending
category: Fixed
release_note_required: true
---
- T273 — Fixed Cockpit toolbar navigation so Cockpit opens correctly after the operator opens Kanban, opens an Assistant message tab, then clicks Cockpit.
  - Technical: clears the local Kanban surface anchor on explicit Cockpit actions before activating the live Cockpit tab.
  - Risk/Migration: none.
