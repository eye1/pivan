---
task: T1135
pr: pending
category: Fixed
release_note_required: true
---

- T1135 — Cockpit ranks context files by their total read size and keeps checklist progress fresh across background sessions without switching views. Tool-result summaries use one consistent presentation boundary.
  - Technical: Per-artifact load/refresh ordering prevents older reads from restoring stale snapshots; existing metrics, compact identity, error and bounded-preview behavior are preserved.
  - Risk/Migration: No task-state migration, automatic execution or runtime installation.
