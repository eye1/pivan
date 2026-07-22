---
task: T680
pr: pending
category: Changed
release_note_required: true
---
- T680 — GUI-started Pi sessions now load a Pivan-owned tool boundary guard that blocks broad home and macOS app-data/privacy-root filesystem calls before execution, while keeping normal workspace, repository, and task-worktree access available.
  - Technical: The Pi RPC launcher keeps `--no-extensions` and explicitly loads only Pivan's bundled guard.
  - Risk/Migration: Released installers or contributor rebuild/relaunch are required before existing apps receive the new runtime guard.
