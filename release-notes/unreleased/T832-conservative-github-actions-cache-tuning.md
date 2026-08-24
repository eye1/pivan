---
task: T832
pr: pending
category: Changed
release_note_required: true
---
- T832 — Made routine Linux CI and nightly macOS validation explicitly reuse npm and Rust/Tauri caches while preserving existing guardrails.
  - Technical: Rust jobs use the existing setup-rust-toolchain cache for `src-tauri`; routine matrix jobs include a matrix-id discriminator and nightly macOS validation uses its own cache key.
  - Risk/Migration: first runs may be cold or evicted by GitHub cache limits; no operator action required.
