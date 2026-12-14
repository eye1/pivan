---
task: T2188
category: Fixed
release_note_required: true
---

- T2188 — `task-ci-wait` now keeps its saved CI setup checks inside the wait's time budget, so a slow Git read reports a pending timeout instead of overrunning `--max-seconds`.
