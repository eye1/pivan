---
task: T2208
category: Changed
release_note_required: true
---

- T2208 — Kanban now says a task is **Assigned to** someone instead of showing a running lock, and Start/Resume refusals tell you whether a worker is still live or a start's outcome is unknown, with the safe next step. Revoking or approving a task chain no longer waits indefinitely when another chain operation is busy; it refuses after a few seconds without making a change.
