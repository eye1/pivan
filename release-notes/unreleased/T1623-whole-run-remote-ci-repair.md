---
task: T1623
pr: pending
category: Changed
release_note_required: true
---

- T1623 — Remote CI Repair now creates one owning task for all verified failures in the selected run attempt, without choosing an individual job. Create-only and create-and-start remain separate; existing job-scoped repairs keep their original scope and consent.
