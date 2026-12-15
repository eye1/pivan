---
task: T2211
category: Changed
release_note_required: true
---

- T2211 — When a required GitHub Actions check is missing, `task-ci-wait` can point you to a failed workflow with no jobs on the same commit, so you can inspect a likely workflow file error without mistaking it for the required check result.
