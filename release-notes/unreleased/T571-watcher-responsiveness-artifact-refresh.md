---
task: T571
pr: pending
category: Fixed
release_note_required: true
---
- T571 — Kept Files-tree interactions responsive during Pi and filesystem activity and made loaded Cockpit artifacts and clean tabs converge automatically to final local file content.
  - Technical: bounds and keys watcher work, rejects stale reads and legacy workspace-contained clone events, and replaces watcher ownership when the selected workspace changes.
  - Risk/Migration: no repository migration or release action; canonical Application Support repositories and worktrees remain observed.
