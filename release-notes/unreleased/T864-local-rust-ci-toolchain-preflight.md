---
task: T864
pr: pending
category: Fixed
release_note_required: true
---
- T864 — Local final Rust CI now selects matching nightly tools on Homebrew/rustup installations without per-task Cargo adapters, and reports unusable prerequisites before expensive validation.
  - Technical: Offline preflight verifies the selected compiler and preserved compiler wrappers; fast and non-Rust profiles retain their existing requirements.
