---
task: T2207
category: Fixed
release_note_required: true
---

- T2207 — Concurrent creators no longer wait indefinitely to reserve or hand off a task. If the app cannot be notified after publication, the warning identifies the published task so you can check it without creating a duplicate.
