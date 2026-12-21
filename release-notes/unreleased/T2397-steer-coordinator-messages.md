---
task: T2397
category: Fixed
release_note_required: true
---

- T2397 — Coordinator messages can reach a busy worker before it finishes. The `task-message` receipt shows how the message was queued, not whether it arrived. Watch events still wait until the worker finishes.
