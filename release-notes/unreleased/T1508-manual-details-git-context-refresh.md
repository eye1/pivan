---
task: T1508
pr: pending
category: Fixed
release_note_required: true
---

- T1508 — Kanban and Cockpit Details now load Workspace Git context once on opening and refresh only when requested. Refreshing keeps the previous root, branch and working-tree facts visible; failed checks mark retained facts as last-known and unconfirmed. Live Diff and independent Resources refresh remain available.
