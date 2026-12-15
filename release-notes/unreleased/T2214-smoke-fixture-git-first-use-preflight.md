---
task: T2214
category: Fixed
release_note_required: true
---

- T2214 — Disposable task-creation smokes check their own Git copy before reporting ready, so a Git startup failure shows up in the launcher instead of as a later handoff timeout.
