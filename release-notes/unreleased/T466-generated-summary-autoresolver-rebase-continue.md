---
task: T466
pr: pending
category: Fixed
release_note_required: true
---
- T466 — Hardened native harness git sync so safe generated-summary rebase conflicts use index-level conflict evidence and refuse to stage regenerated summary files that still contain conflict markers.
  - Technical: Adds a `git ls-files -u` fallback around generated-summary autoresolution and targeted Rust coverage for marker-free generated index conflicts.
  - Risk/Migration: none.
