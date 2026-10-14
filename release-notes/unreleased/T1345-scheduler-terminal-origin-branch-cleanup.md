---
task: T1345
pr: pending
category: Changed
release_note_required: true
---

- T1345 — The existing hourly cleanup scheduler can remove stale delivered origin feature branches for Done or Cancelled tasks, even after their worktrees and scratch are gone.
  - Technical: The current tip must be at least seven full days old by UTC committer time. Fresh exclusive task ownership, GitHub protection/default/open-PR evidence and direct or exact-head merged-PR delivery are required. Compare-and-delete leases preserve concurrent replacements; uncertain outcomes are reconciled before retry. Local heads and tracking refs are preserved.
  - Risk/Migration: This independently removes remote refs; physical worktree and scratch policies do not change. Open PRs, protected/shared/checked-out branches, undelivered local work and unknown evidence preserve candidates. Requires a matching app/harness package; source delivery does not install or restart Pivan.
