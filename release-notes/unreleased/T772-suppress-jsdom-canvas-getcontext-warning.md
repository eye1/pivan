---
task: T772
pr: pending
category: Fixed
release_note_required: true
---
- T772 — Suppressed repeated jsdom canvas `getContext` diagnostics from local Vitest runs without adding the native `canvas` package.
  - Technical: Adds a Vitest-only no-op 2D canvas context shim for tests that load screenshot-related dependencies.
  - Risk/Migration: none.
