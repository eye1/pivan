---
task: T404
pr: pending
category: Changed
release_note_required: true
---

- T404 — Kanban Resume now opens the resumed Pi session in Cockpit Session and only auto-sends `resume work` when preserved session history indicates continuation is needed.
  - Technical: Gates the continuation prompt on the latest meaningful preserved-session activity while preserving the exact `resume work` input for interrupted/non-assistant histories.
  - Risk/Migration: none.
