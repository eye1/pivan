---
task: T844
pr: pending
category: Fixed
release_note_required: true
---
- T844 — Fixed guided Create task sessions so successful create-task-stub helper runs keep their Bash command metadata through sparse streaming updates and assign the new Cockpit task reliably.
  - Technical: preserves richer per-tool Pi RPC metadata across partial tool-output updates before final tool results are processed.
  - Risk/Migration: no operator action required beyond receiving the updated app build.
