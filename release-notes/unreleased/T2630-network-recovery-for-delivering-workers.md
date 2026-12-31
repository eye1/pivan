---
task: T2630
category: Fixed
release_note_required: true
---

- T2630 — After an internet outage, interrupted sessions now continue by themselves: task workers that are delivering a PR, Codex models, and Duty, assistants or workers that a Pivan message had just woken.
  - Technical: Recovery follows the saved run state instead of the `Running` substate, the last error before settlement decides, WebSocket errors, WebSocket idle timeouts and `other side closed` count as connection failures, and a delivery that starts a turn is authorized like typed input.
  - Risk/Migration: none.
