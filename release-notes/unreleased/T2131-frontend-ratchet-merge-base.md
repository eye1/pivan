---
task: T2131
category: Fixed
release_note_required: true
---

- T2131 — Frontend lint no longer flags existing test entries or byte limits just because a branch is behind `main`. Changes introduced by the branch are still checked locally and in CI.
