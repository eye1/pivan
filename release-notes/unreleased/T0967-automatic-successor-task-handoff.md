---
task: T0967
pr: pending
category: Added
release_note_required: true
---

- T0967 — Explicitly authorize one successor in Kanban to start in a separate background session after verified predecessor completion, retaining the successor's human gates and normal startup safety.
  - Technical: Run-bound registration, finalizer completion and Pi settlement feed a durable native ledger; replay and uncertain startup never launch a second worker. Guided Create autostart remains separate.
  - Risk/Migration: Off by default. Requires coordinated app/runtime upgrade and authorization before a fresh predecessor Start; no catch-up launch of finished tasks or automatic restart of paused/failed runs. Source merge does not upgrade the installed app.
