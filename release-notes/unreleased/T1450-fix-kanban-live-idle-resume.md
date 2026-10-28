---
task: T1450
pr: pending
category: Fixed
release_note_required: true
---

- T1450 — Kanban no longer offers Resume for an already connected idle task session, including sessions waiting for operator input without a new model turn. Genuinely disconnected sessions remain resumable, and duplicate Resume requests are rejected before startup.
