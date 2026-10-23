---
task: T1409
pr: pending
category: Fixed
release_note_required: true
---

- T1409 — Artifact Drive backup failures now explain the safe failure category, stage and next action in Settings and Scheduler, retaining known partial effects and captured attempt/target context without exposing provider output or credentials.
  - Technical: Empty rclone version output now returns a dependency diagnostic instead of escaping failure handling. Unknown/older diagnostics stay explicitly unknown; five-minute spacing, verification and no-delete rules are unchanged.
  - Risk/Migration: No configuration migration. Source/offline recovery does not establish the cause or recovery of an existing live Drive incident; installed adoption requires a separately authorized update.
