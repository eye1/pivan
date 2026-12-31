---
task: T2630
category: Fixed
release_note_required: true
---

- T2630 — After an internet outage, task workers now continue by themselves while delivering a PR too, and with Codex models.
  - Technical: Recovery follows the saved run state instead of the `Running` substate, the last error before settlement decides, and WebSocket errors, WebSocket idle timeouts and `other side closed` count as connection failures.
  - Risk/Migration: none.
