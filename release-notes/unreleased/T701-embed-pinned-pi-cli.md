---
task: T701
pr: pending
category: Changed
release_note_required: true
---
- T701 — GUI Pi RPC sessions now use a bundled pinned Pi CLI by default while still relying on an external Node runtime; npm and system Pi are no longer runtime requirements for the default GUI path.
  - Technical: `PIVAN_PI_RPC_SOURCE=system` deliberately selects the system Pi CLI for development/testing, and diagnostics report bundled Pi, system Pi, Node, and npm runtime roles.
  - Risk/Migration: install or expose Node if missing; reinstall/rebuild Pivan if the bundled Pi resource is missing.
