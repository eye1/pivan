---
task: T1266
pr: pending
category: Fixed
release_note_required: true
---

- T1266 — Remote CI error details now lead with failed requests and affected tasks, rather than misleading pending-task context. All five task rows are reserved for failures, with explicitly scoped overflow; monitoring context remains secondary without changing CI observations or gates.
