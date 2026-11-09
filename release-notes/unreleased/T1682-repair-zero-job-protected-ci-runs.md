---
task: T1682
pr: pending
category: Fixed
release_note_required: true
---

- T1682 — Repair can investigate a failed protected CI run even when GitHub reports no jobs, with an honest unavailable-cause diagnosis and the usual explicit repair-task controls. Newer running or recovered attempts produce actionable refresh guidance without creating stale repair work.
