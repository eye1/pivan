---
task: T608
pr: pending
category: Changed
release_note_required: true
---
- T608 — Decoupled routine push CI from macOS runners while preserving Linux build/test guardrails, adding a required local full Tauri/coverage profile for applicable changes, and introducing change-aware nightly macOS validation.
  - Technical: source-impacting push CI now runs uninstrumented Vitest and Rust format/guardrails/clippy/build/tests on Ubuntu; macOS full Tauri build plus frontend/Rust coverage runs through the local profile and the single scheduled/manual nightly workflow.
  - Risk/Migration: contributors must run `npm run ci:local-full` for source, dependency, workflow/build/config/script, or mixed changes before PR handoff; docs/release-note/PR-asset-only changes remain exempt.
