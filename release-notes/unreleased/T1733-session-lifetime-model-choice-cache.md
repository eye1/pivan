---
task: T1733
pr: pending
category: Changed
release_note_required: true
---

- T1733 — Reopening model dialogs reuses compatible choices throughout the app session instead of rediscovering them after a minute. Refresh keeps previous choices visible if discovery fails; account, workspace and integration changes discard incompatible results. External CLI changes without an app signal require Refresh; choices do not prove current access or authorize launch.
