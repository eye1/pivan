---
task: T1086
pr: pending
category: Fixed
release_note_required: true
---

- T1086 — Sources worktree removal can now verify and remove completed, receipt-backed task worktrees even when the task's recorded feature branch is stale, while still preserving branch, task-document, scratch and unsafe-worktree protections.
  - Technical: Manual removal recovers only one receipt-backed repository association from current Git common-dir/current-branch evidence and reruns delivery/safety checks before ordinary `git worktree remove`; final local CI also reuses the installed managed Python for task-bound runs when the ambient `python3` is too old.
  - Risk/Migration: Source delivery only until a packaged Pivan update is installed; no live operator worktree is removed by this change.
