---
task: T1421
pr: pending
category: Changed
release_note_required: true
---

- T1421 — Closed-task scratch now expires seven full days after its latest proven actual closure, even while sessions or processes remain active. Reopening protects it; closing again restarts the seven-day clock.
  - Technical: Canonical scratch uses fresh committed lifecycle proof, shared participant admission and no-follow deletion. Missing actual closure time is diagnosed without inventing a date or first-observed grace. Scheduler cadence and separate worktree, branch, manual-removal and legacy-cleanup policies are unchanged.
  - Risk/Migration: Expired scratch is irreversibly discarded beneath live users/processes, including tracked files, unpublished nested repositories, dirty contents and temporary evidence. Locks, leases, receipts, CI and remaining worktrees do not preserve it. External symlink targets, task state and refs are not deleted by scratch expiry. Keep durable evidence outside scratch. Requires a separately installed compatible app/harness; source delivery does not update running participants, and rollback cannot recover deleted scratch.
