---
task: T2637
category: Fixed
release_note_required: true
---

- T2637 — Merging a PR after `main` has moved now runs the repository's quick whole-tree checks on the combined result first and refuses a finding or conflict, for example two changes that pass alone but exceed a size limit together. Needs a repository that lists its checks in `.pivan/merge-checks`.
