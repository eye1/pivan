---
task: T1861
pr: pending
category: Added
release_note_required: true
---

- T1861 — Task Details now has a Resume button beside the recorded AI session that reopens that exact session, like New AI Session → Resume. It is disabled when the session is already open or its file no longer exists.
  - Technical: shares the existing exact-file lookup, open-tab exclusion and selected-history launch; task-run Resume and task state are unchanged.
