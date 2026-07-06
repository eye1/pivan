---
task: T507
pr: pending
category: Fixed
release_note_required: true
---
- T507 — Synced the app-maintained workspace scaffold with the current RepoHub harness so About/startup readiness no longer warns about template drift for the canonical workspace, including the new `bash-cli` skill guidance.
  - Technical: Refreshes the scaffold-owned `rh-task`, task-state, bootstrap, and `bash-cli` files and keeps drift guardrails/tests aligned.
  - Risk/Migration: none.
