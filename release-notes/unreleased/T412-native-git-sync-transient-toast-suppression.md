---
task: T412
pr: 280
category: Fixed
release_note_required: true
---
- T412 / PR #280 — Suppressed stale red Pi git-sync error toasts for retryable dirty-worktree rebase refusals that RepoHub will retry automatically.
  - Technical: first dirty-rebase turn-done failure is quiet, repeated failures show one auto-dismissing info notice, and successful sync clears the transient episode.
  - Risk/Migration: none; non-transient git failures still surface as persistent errors.
