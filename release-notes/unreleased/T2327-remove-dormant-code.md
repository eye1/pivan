---
task: T2327
category: Internal
release_note_required: true
---

- T2327 — Removed unused main-window filesystem access, a retired storage inventory operation, and dead Rust, TypeScript, and Python code. Current app behavior is unchanged.
  - Risk/Migration: Apps older than v0.2.44 can no longer request the legacy storage inventory from the current harness.
