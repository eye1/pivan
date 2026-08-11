---
task: T760
pr: pending
category: Changed
release_note_required: true
---
- T760 — Added compact route indicators to Pi activity-feed tool rows so operators can distinguish streaming, running, completed, error, and stale pending tool calls without extra transcript status rows.
  - Technical: derives the indicator from existing activity-feed render state and pending-tool timing.
  - Risk/Migration: none.
