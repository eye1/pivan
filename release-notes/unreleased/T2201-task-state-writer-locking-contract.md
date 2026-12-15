---
task: T2201
category: Changed
release_note_required: true
---

- T2201 — Task commands now wait up to five seconds for another writer instead of hanging or failing immediately. If the task folder, Kanban card or checklist stays busy, the message names it, confirms the write made no change and tells you how to retry. Background writers never wait.
