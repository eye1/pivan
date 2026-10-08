---
task: T1268
pr: pending
category: Fixed
release_note_required: true
---

- T1268 — Long-running tools no longer appear falsely STALE or carry live timers in the activity feed. Session and Indicators instead show one execution-only timer for the longest-running active tool, hidden when execution ends; argument preparation and detailed timing statistics remain separate.
