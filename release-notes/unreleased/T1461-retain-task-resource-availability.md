---
task: T1461
pr: pending
category: Fixed
release_note_required: true
---

- T1461 — Task resources in Kanban and Cockpit Details keep their last checked availability during refresh, so Reveal and Git shortcuts stay usable while checks are pending. Resource checks run on opening Details, target changes or manual Refresh; confirmed errors and removed targets still disable actions.
