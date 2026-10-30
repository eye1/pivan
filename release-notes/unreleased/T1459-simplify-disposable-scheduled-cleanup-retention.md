---
task: T1459
pr: pending
category: Changed
release_note_required: true
---

- T1459 — Scheduled cleanup now treats closed-task resources as explicitly disposable: source worktrees after six hours, scratch and associated origin branches after seven days, all measured from the current owner-written Closed at instant.
  - Technical: One current association scan replaces repeated Git-history, delivery and provider permission proofs. Exact target/receipt safeguards, current shared/default/base exclusions, expected-SHA remote deletion, server protection and uncertain-effect reconciliation remain.
  - Risk/Migration: Open PRs, checked-out or undelivered source and remote-only contents do not protect overdue closed-task refs; recovery may require a new task/worktree and cannot guarantee discarded content. A late reopen or new claimant may race disposal. Missing or invalid closure dates retain resources without automatic backfill/grace. Manual cleanup is unchanged; source delivery alone does not activate installed behavior.
