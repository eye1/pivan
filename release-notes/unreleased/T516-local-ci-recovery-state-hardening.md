---
task: T516
pr: pending
category: Fixed
release_note_required: true
---
- T516 — Local harness Check status now recovers from transient failed or unavailable states when later monitor snapshots pass, and stale failures are marked unknown/unavailable when a sweep completes without a fresh snapshot.
  - Technical: The CI monitor starts the backend scheduler only after the frontend snapshot listener is registered, reducing missed initial local-check snapshots.
  - Risk/Migration: none.
