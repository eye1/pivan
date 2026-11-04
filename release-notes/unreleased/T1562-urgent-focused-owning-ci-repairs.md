---
task: T1562
pr: pending
category: Changed
release_note_required: true
---

- T1562 — New Remote CI repair tasks prioritize restoring the failed CI path with the smallest necessary correction and sufficient focused validation, instead of routine full CI, app builds or separate smoke steps for localized nonvisual repairs. Explicit validation requirements and safety gates still apply; existing task packets are unchanged.
