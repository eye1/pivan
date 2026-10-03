---
task: T1127
pr: pending
category: Changed
release_note_required: true
---

- T1127 — Pivan automatically removes entire app-owned task worktrees 24 hours after Done or Cancelled, at the first available deadline or resume opportunity.
  - Technical: Exact exclusive ownership, primary-clone/path protection and active-use checks remain; branch refs, task records and seven-day scratch retention are unchanged. Manual Sources removal retains its clean/merged safeguards.
  - Risk/Migration: Terminal-task worktrees are disposable, including dirty, untracked, ignored, unmerged and unpushed contents. No files are archived or selectively preserved; removal can irreversibly lose uncommitted work. Old trustworthy terminal timestamps may already be due after adoption; missing timestamps receive one persisted 24-hour grace. Requires a matching packaged app/runtime; this task does not release or install it.
