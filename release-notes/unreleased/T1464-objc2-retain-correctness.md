---
task: T1464
pr: pending
category: Fixed
release_note_required: true
---

- T1464 — Adopt the upstream objc2 0.6.5 fix for Objective-C retain correctness in optimized Apple Silicon macOS builds.
  - Technical: Update the compatible transitive dependency without changing Tauri or its plugins.
  - Risk/Migration: No migration required; this addresses upstream library correctness, not a reproduced Pivan-specific crash.
