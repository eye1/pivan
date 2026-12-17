---
task: T2303
category: Fixed
release_note_required: true
---

- T2303 — When a required CI check finishes during `task-ci-wait`, the command can verify it right away instead of waiting a full poll interval. It still reports readiness only after a fresh, consistent check of the same PR commit.
