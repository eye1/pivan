---
task: T357
pr: pending
category: Fixed
release_note_required: true
---
- T357 — Fixed Sidebar Pi session row clicks so they reveal Cockpit Session for the clicked session even when Kanban or another editor surface is currently visible.
  - Technical: records repeated tab activation requests so idempotent Cockpit activations can clear the Kanban overlay without making the top-level Pi Sessions tab auto-open Cockpit.
  - Risk/Migration: none.
