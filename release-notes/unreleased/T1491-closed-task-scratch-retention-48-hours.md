---
task: T1491
pr: pending
category: Changed
release_note_required: true
---

- T1491 — Closed-task scratch becomes eligible for automatic cleanup after 48 elapsed hours instead of seven days, at the next ordinary scheduler opportunity. Worktrees remain at six hours and origin feature refs at seven days, all from current canonical closure.
  - Risk/Migration: A separately authorized compatible runtime update can expire scratch already older than 48 hours without a new grace period. Preserve necessary outputs and durable textual evidence before expiry; deleted scratch is not recoverable by rolling back. Source delivery does not install the policy or authorize manual cleanup.
