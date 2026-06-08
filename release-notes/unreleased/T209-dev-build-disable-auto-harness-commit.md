---
task: T209
pr: pending
category: Changed
release_note_required: true
---
- T209 — Dev builds no longer run native Pi/harness git sync by default, preventing local dev app instances from auto-committing harness/control changes normally handled by production.
  - Technical: set `VITE_REPOHUB_DEV_NATIVE_GIT_SYNC=1` when intentionally testing native Pi lifecycle git sync in dev; production builds remain enabled by default.
  - Risk/Migration: manual git status/diff and manual commit/push actions are unchanged.
