---
task: T2637
category: Fixed
release_note_required: true
---

- T2637 — Merging a PR after `main` has moved now checks the combined result first and refuses it when two changes that pass alone would break `main` together. Needs a repository that lists its checks in `.pivan/merge-checks`.
