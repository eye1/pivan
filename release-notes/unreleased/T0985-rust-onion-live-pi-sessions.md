---
task: T0985
pr: pending
category: Internal
release_note_required: true
---

- T0985 — Make live Pi session startup, streaming and cleanup independently testable while preserving existing session behavior.
  - Technical: Framework-free lifecycle and command orchestration with explicit native Pi wire and Tauri event adapters; deterministic failure, retry, abort and resource-ownership coverage.
  - Risk/Migration: No protocol or data migration. Runtime scheduling, admission lifetimes and public events remain unchanged.
