---
task: T1312
pr: pending
category: Changed
release_note_required: true
---

- T1312 — Scheduler now uses a stable interest order, placing task and CI observations first and conditional session/outage jobs at the bottom. Rows stay in place as activity and results change; scheduling and read-only behavior are unchanged.
