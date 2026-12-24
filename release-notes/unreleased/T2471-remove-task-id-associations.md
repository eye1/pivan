---
task: T2471
category: Removed
release_note_required: true
---

- T2471 — Pivan no longer reads the old three-digit task-ID association file; task IDs stay strictly T0001–T9999.
  - Technical: removed `.pivan/task-id-associations.json` readers in Rust, TypeScript and Python, the `task-id-migration-required` receipt path and the old migration lock name.
  - Risk/Migration: none; the workspace no longer has the file.
