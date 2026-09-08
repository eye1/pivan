---
task: T0888
pr: 93
category: Changed
release_note_required: true
---

- T0888 / PR #93 — Standardized task identities on T0001–T9999, with strict validation, safe allocator exhaustion and explicit migration diagnostics.
  - Technical: Adds scoped historical associations preserving original receipt commits/paths and sessions while readers project canonical identities. Existing branch/worktree and artifact identities remain intact. The existing workspace conversion uses task-local one-time tooling, not a packaged migration CLI.
  - Risk/Migration: Breaking workspace format change. Upgrade the app and harness together, review the migration manifest, prove recovery and pause all writers before coordinated workspace cutover. Legacy workspaces are not migrated automatically; see `docs/task-id-migration.md`.
