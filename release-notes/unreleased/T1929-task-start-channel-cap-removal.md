---
task: T1929
category: Fixed
release_note_required: true
---

- T1929 — Leftover session channels no longer hit a storage cap that blocks task starts. Pivan automatically removes channels that no running session or worker holds.
