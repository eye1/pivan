---
task: T2210
category: Changed
release_note_required: true
---

- T2210 — Contributor checks now point to the shared locking helpers when new code takes a file lock directly or introduces a detectable unbounded wait. Reviewed exceptions must name the exact site and its regression test.
