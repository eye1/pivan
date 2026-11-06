---
task: T1634
pr: pending
category: Changed
release_note_required: true
---

- T1634 — Cockpit Diff now filters captured edits by Worktree, Scratch and Task harness, without pin/follow modes. Your selected file stays selected while incoming edits update its history.
  - Only Worktree starts enabled. Independent category choices are shared across Cockpit sessions until app restart; all categories can be turned off.
  - Task source aliases count as Worktree before scratch/harness classification. Primary repository clones are excluded; this view is captured session history, not a complete repository comparison.
