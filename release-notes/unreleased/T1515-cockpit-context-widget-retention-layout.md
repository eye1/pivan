---
task: T1515
pr: pending
category: Fixed
release_note_required: true
---

- T1515 — Keep the Cockpit context composition's last validated values during refresh and transient failures, with clear freshness labels. Prevent timing values from colliding with context, bound snapshot refresh bursts, and remove the persistent explanatory paragraph.
- Disposable dev smoke can explicitly opt into a presented startup window without changing production permissions; live assertions still determine whether smoke passes.
