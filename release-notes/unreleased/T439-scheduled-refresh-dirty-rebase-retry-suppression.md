---
task: T439
pr: pending
category: Fixed
release_note_required: true
---
- T439 — Suppressed scheduled-refresh dirty-checkout rebase cleanup errors until RepoHub exhausts its retry window, then shows actionable primary-checkout guidance.
  - Technical: Narrows the retry suppression to scheduled harness cleanup failures matching dirty-worktree rebase refusal text.
  - Risk/Migration: none.
