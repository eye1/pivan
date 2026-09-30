---
task: T1094
pr: pending
category: Fixed
release_note_required: true
---

- T1094 — Kanban task prompts and runbooks now keep recorded source worktrees available through close verification before cleanup, avoiding missing-source terminalizer failures after PR merge.
  - Technical: Dispatcher prompt contracts and repository task workflow docs now order terminal verifier/finalizer before source worktree cleanup or a recorded keep reason.
  - Risk/Migration: Existing local delivery evidence remains fail-closed when recorded source evidence is missing, dirty, stale, foreign, or unsynchronized.
