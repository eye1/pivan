---
task: T401
pr: pending
category: Added
release_note_required: true
---
- T401 — Added a toolbar network availability indicator for covered RepoHub Git/GitHub outages so background offline failures are visible without repeating persistent error toasts.
  - Technical: covered native harness git sync and CI monitor network failures feed a derived Redux status with periodic recovery clearing.
  - Risk/Migration: none.
