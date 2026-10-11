---
task: T1313
pr: pending
category: Changed
release_note_required: true
---

- T1313 — Task cleanup now runs at workspace open/resume, then hourly after each completed sweep. Exclusively owned source worktrees become eligible six hours after the latest task closure; scratch keeps its seven-day policy.
  - Technical: Remote CI and lifecycle events no longer wake cleanup. Terminal provenance, generation-bound grace, exclusive ownership, admission, locks and current live-use checks still protect resources; branch refs, task state and CI history remain intact.
  - Risk/Migration: Whole-worktree disposal discards dirty, untracked, ignored, unmerged and unpushed contents even with failed, pending or missing CI. Preserve valuable work before closing a task. Legacy physical-age records never grant early disposal. This source change requires a separately authorized matching app/harness update and relaunch; it does not install or clean existing operator resources.
