---
task: T867
pr: pending
category: Fixed
release_note_required: true
---

- T867 — Fixed macOS local-CI temporary-file collisions so fast, final, and nested validation runs no longer need a `TMPDIR` workaround.
  - Technical: Portable unique decision files and invocation-owned cleanup preserve other runs and existing temporary files; catchable interruptions exit unsuccessfully.
  - Risk/Migration: No environment changes required. Concurrent builds in the same checkout remain unsupported.
