---
task: T1322
pr: pending
category: Fixed
release_note_required: true
---

- T1322 — Scheduled cleanup now removes correctly owned temporary worktrees on the first hourly sweep six hours after the latest closure, even when stale participant receipts, retained sessions or active processes exist. Reopening protects a worktree; closing again starts a new grace period.
  - Technical: Physical cleanup no longer depends on global participant quiescence or exclusive shared-participant admission. Fresh task/target ownership and lifecycle boundaries remain mandatory; individual failures do not block other targets and safely retry on later hourly sweeps. Scratch and confirmed manual removal keep their independent protections.
  - Risk/Migration: The six-hour reopen grace is the only activity-independent retention period. Overdue closed-task worktrees can disappear beneath live processes, discarding dirty, untracked, ignored, unmerged and unpushed local contents. Branch refs, primary clones, task state, scratch and CI history remain. Adoption requires a later compatible package/install; this source change does not restart or patch the running app.
