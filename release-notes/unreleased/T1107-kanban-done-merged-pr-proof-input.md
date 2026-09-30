---
task: T1107
pr: pending
category: Fixed
release_note_required: true
---

- T1107 — Kanban Done declarations can accept exact merged PR proof after squash delivery instead of refusing valid source evidence.
  - Technical: Optional source transition `--pr-json` binds scratch proof to recorded repository/PR identity and branches while retaining validation, smoke and close gates.
  - Risk/Migration: Requires compatible packaged helpers; source delivery does not upgrade an installed app or running session.
