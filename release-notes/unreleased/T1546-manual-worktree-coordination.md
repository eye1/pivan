---
task: T1546
pr: pending
category: Fixed
release_note_required: true
---

- T1546 — Confirmed manual worktree removal no longer stays blocked by unlocked release-packaging or task-creation coordination files. Active holders still require a fresh Recheck after they finish; real Git locks and unsafe or replaced markers remain protected.
  - Risk/Migration: requires a matching released app/runtime; source delivery does not remove existing worktrees or reconcile absent registrations.
