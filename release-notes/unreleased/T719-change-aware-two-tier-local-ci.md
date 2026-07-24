---
task: T719
pr: pending
category: Changed
release_note_required: true
---
- T719 — Added change-aware local CI tiers so agents can run cheap affected-domain iteration feedback and one synchronized final local profile without unrelated local coverage or domain builds.
  - Technical: `ci:local-fast` and `ci:local-full` classify committed plus local working-tree changes, route narrow frontend/Rust/harness profiles, and fail closed to the complete non-coverage profile for mixed or ambiguous changes.
  - Risk/Migration: nightly macOS validation remains the frontend and Rust coverage owner; agents should fetch/merge `origin/main` before the final local profile.
