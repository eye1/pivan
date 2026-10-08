---
task: T1267
pr: pending
category: Fixed
release_note_required: true
---

- T1267 — Repeated task-scratch log links in Session and Debug stay clickable across supported format/lint and Python/status/printf/tail command sequences. Missing origin and context-mutating or unknown commands still leave references unavailable rather than guessing stale paths.
