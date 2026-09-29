---
task: T1073
pr: pending
category: Fixed
release_note_required: true
---

- T1073 — Remote CI now quietly retries detailed stale-read conflicts instead of showing a misleading observation-unavailable warning. Persistent contention retains the last actual observation; genuine errors and unsafe-write refusals remain visible.
