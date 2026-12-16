---
task: T2283
category: Fixed
release_note_required: true
---

- T2283 — On non-macOS platforms, removing a Git worktree no longer stops live file watching when its metadata path vanishes during re-registration.
  - Technical: The portable notify adapter tolerates only `PathNotFound` for a path that disappears between planning and an incremental reconcile; every other registration error stays fatal.
  - Risk/Migration: none.
