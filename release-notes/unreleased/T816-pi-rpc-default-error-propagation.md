---
task: T816
pr: pending
category: Fixed
release_note_required: true
---
- T816 — Surfaced unhandled Pi RPC/provider runtime errors as visible Cockpit Session errors so failed prompts, WebSocket/Codex failures, overload responses, and initial prompt send failures do not leave sessions silently running.
  - Technical: preserves context-overflow compaction as a non-terminal recovery path while terminal default errors settle the cockpit idle and trigger the existing turn-done git-sync flow.
  - Risk/Migration: no operator action required; ships with the next app release.
