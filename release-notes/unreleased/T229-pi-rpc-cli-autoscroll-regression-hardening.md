---
task: T229
pr: pending
category: Fixed
release_note_required: true
---
- T229 — Restored Pi RPC CLI activity-feed autoscroll so long assistant output follows the newest lines by default while preserving deliberate manual scrollback.
  - Technical: adds a bottom sentinel plus mutation/resize follow scheduling and narrows feed-level pointer scroll detection so interactive transcript controls are not mistaken for scrollbar drags.
  - Risk/Migration: none.
