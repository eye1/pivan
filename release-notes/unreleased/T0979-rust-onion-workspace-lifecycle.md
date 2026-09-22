---
task: T0979
pr: pending
category: Internal
release_note_required: true
---

- T0979 — Made workspace selection, setup and bounded file-operation contracts independently testable while preserving existing selection, path-safety and file behavior.
  - Technical: Framework-free lifecycle/file use cases, explicit native adapters, compatibility fixtures and documented partial-effect ownership.
  - Risk/Migration: No workspace migration, scaffold content change or new filesystem permissions.
