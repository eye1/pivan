---
task: T472
pr: pending
category: Fixed
release_note_required: true
---
- T472 — Fixed Pi sessions that could remain Running after the final assistant stream ended, so completed answers settle to Idle and AI Trace switches to completed markdown rendering.
  - Technical: Uses the `message_end` event as a bounded fallback through the shared Pi RPC idle-settle path when `done`/idle does not arrive.
  - Risk/Migration: none.
