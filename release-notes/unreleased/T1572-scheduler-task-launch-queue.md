---
task: T1572
pr: pending
category: Changed
release_note_required: true
---

- T1572 — Scheduler now labels the Task launch queue clearly and places it after Memory sampling, before Session maintenance. Queue checks and reconciliation owners are distinct from task launches; unavailable queue depth and individual launch status are explicit, and retained adverse owner results remain visible. Launch behavior and safety gates are unchanged.
