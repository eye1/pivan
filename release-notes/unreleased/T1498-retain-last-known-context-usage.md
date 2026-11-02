---
task: T1498
pr: pending
category: Fixed
release_note_required: true
---

- T1498 — Keep the last known context usage visible when a session refresh has no valid reading, including during model waits and tool execution. Real zero and lower readings still update normally, and replacement sessions start fresh.
