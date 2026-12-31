---
task: T2614
category: Fixed
release_note_required: true
---

- T2614 — Close tasks with a recorded close time so scheduled cleanup can run. Cancel through `task-finalize --cancel` to see which worktree changes, local commits and open PRs are at risk and when. Use `task-retention inspect --task` to see the cleanup plan for one task.
