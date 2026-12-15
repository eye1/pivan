---
task: T2209
category: Changed
release_note_required: true
---

- T2209 — Storage cleanup, worktree removal, retention and monitoring now share one set of locking rules with the rest of Pivan. When a file or folder is busy, these actions stop before changing anything and say what is busy and what to do next. Local CI history no longer waits indefinitely for another writer; after a few seconds it skips that history entry and leaves the check result unchanged.
