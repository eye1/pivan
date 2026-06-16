---
task: T260
pr: pending
category: Added
release_note_required: true
---
- T260 — Added a Pi RPC status-bar thinking-level indicator so operators can see the active thinking level and click it to open the existing Pi settings.
  - Technical: fetches settings on Pi connection, derives the compact `Think: <level>` badge from `settingsData.thinkingLevel`, and keeps the badge hidden until the value is known.
  - Risk/Migration: none.
